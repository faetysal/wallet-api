'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHmac } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const request = require('supertest');

// Fail closed before loading application modules or touching the database.
const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/wallet_test') {
  throw new Error('TEST_DATABASE_URL must point to a disposable database named wallet_test');
}
process.env.DATABASE_URL = url;
process.env.NODE_ENV = 'test';
process.env.PAYMENTX_WEBHOOK_SECRET = 'integration-test-secret-not-for-production';
const pool = require('../src/config/database');
const app = require('../src/app'); // Assumes module.exports = app; must not listen on import.
const api = request(app);
const q = (sql, args) => pool.query(sql, args);
const one = async (sql, args) => (await q(sql, args)).rows[0];
const ok = r => assert.ok([200, 201].includes(r.status), `${r.status}: ${JSON.stringify(r.body)}`);
let a, b, c;

before(async () => {
  assert.equal((await one('SELECT current_database() AS name')).name, 'wallet_test');
  await q('SELECT 1 FROM ledger_entries LIMIT 1');
});
after(async () => { await pool.end(); });
beforeEach(async () => {
  // Only in the dedicated test database; never run this against real data.
  await q('TRUNCATE outbox_events, payment_events, idempotency_keys, ledger_entries, transactions, wallets, ledger_accounts, customers');
});
async function customer(email = `${randomUUID()}@example.test`) {
  const r = await api.post('/customers').send({ email, firstName: 'Test', lastName: 'Customer' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return one('SELECT * FROM customers WHERE email=$1', [email.toLowerCase()]);
}
async function wallet() {
  const owner = await customer();
  const r = await api.post('/wallets').send({ customerId: owner.id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return one('SELECT * FROM wallets WHERE customer_id=$1', [owner.id]);
}
async function pending(w, amount = '100000') {
  return one(`INSERT INTO transactions(reference,transaction_type,status,amount,currency,destination_wallet_id)
    VALUES($1,'deposit','pending',$2,'NGN',$3) RETURNING *`, [`DEP-${randomUUID()}`, amount, w.id]);
}
function event(t, overrides = {}) {
  return { event_id: randomUUID(), event_type: 'payment.successful', data: { reference: t.reference, amount: String(t.amount), currency: 'NGN', status: 'successful', ...overrides } };
}
function webhook(e, invalid = false) {
  const raw = JSON.stringify(e);
  const sig = invalid ? '00'.repeat(32) : createHmac('sha256', process.env.PAYMENTX_WEBHOOK_SECRET).update(raw).digest('hex');
  return api.post('/webhooks/paymentx').set('Content-Type','application/json').set('x-paymentx-signature',sig).send(raw);
}
async function fund(w, amount = '100000') { const t = await pending(w, amount); assert.equal((await webhook(event(t))).status, 200); return t; }
async function setup() { a = await wallet(); b = await wallet(); c = await wallet(); await fund(a); }
function transfer(amount = '25000', key = randomUUID(), from = a, to = b) {
  return api.post('/transfers').set('Idempotency-Key',key).send({sourceWalletId:from.id,destinationWalletId:to.id,amount});
}
async function balances(...expected) {
  for (const [w, value] of expected) assert.equal(String((await one('SELECT balance FROM wallets WHERE id=$1',[w.id])).balance),value);
}
async function count(table, where = 'TRUE') { return Number((await one(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)).n); }
async function consistent() {
  assert.equal((await q(`SELECT w.id FROM wallets w LEFT JOIN ledger_entries l ON l.ledger_account_id=w.ledger_account_id GROUP BY w.id,w.balance HAVING w.balance <> COALESCE(SUM(CASE WHEN l.entry_type='credit' THEN l.amount ELSE -l.amount END),0)`)).rowCount,0);
  assert.equal((await q(`SELECT t.id FROM transactions t LEFT JOIN ledger_entries l ON l.transaction_id=t.id WHERE t.status='successful' GROUP BY t.id,t.amount HAVING count(l.id)<2 OR COALESCE(sum(l.amount) FILTER(WHERE l.entry_type='debit'),0)<>t.amount OR COALESCE(sum(l.amount) FILTER(WHERE l.entry_type='credit'),0)<>t.amount`)).rowCount,0);
}
async function posted() { return one("SELECT * FROM transactions WHERE transaction_type='transfer' AND status='successful'"); }
const scoped = (url, w) => api.get(url).set('X-Customer-Id',w.customer_id);

test('health, customer creation, duplicate email and invalid input', async () => {
  assert.equal((await api.get('/health')).status,200);
  await customer('ada@example.test');
  assert.equal((await api.post('/customers').send({email:'ADA@example.test',firstName:'Ada',lastName:'Test'})).status,409);
  assert.equal((await api.post('/customers').send({email:'invalid'})).status,400);
});
test('wallet creation, zero balance, retrieval and missing customer', async () => {
  const w = await wallet(); await balances([w,'0']);
  assert.equal((await api.get(`/wallets/${w.id}`)).status,200);
  assert.equal((await api.get(`/wallets/${w.id}/balance`)).status,200);
  assert.equal((await api.post('/wallets').send({customerId:randomUUID()})).status,404);
  assert.equal((await api.get(`/wallets/${randomUUID()}`)).status,404);
});
test('transfer posts exact balances, correct ledger accounts and outbox', async () => {
  await setup(); ok(await transfer()); await balances([a,'75000'],[b,'25000']);
  const t = await posted(); assert.ok(t);
  const entries = (await q('SELECT ledger_account_id,entry_type,amount FROM ledger_entries WHERE transaction_id=$1 ORDER BY entry_type',[t.id])).rows;
  assert.deepEqual(entries.map(e=>[e.ledger_account_id,e.entry_type,String(e.amount)]),[[b.ledger_account_id,'credit','25000'],[a.ledger_account_id,'debit','25000']]);
  assert.equal((await q("SELECT 1 FROM outbox_events WHERE transaction_id=$1 AND event_type='transfer.completed'",[t.id])).rowCount,1); await consistent();
});
test('insufficient funds and invalid requests do not post', async () => {
  await setup(); assert.equal((await transfer('100001')).status,409);
  for(const amount of ['0','-1','1.5','9223372036854775808']) assert.equal((await transfer(amount)).status,400);
  assert.equal((await transfer('1',randomUUID(),a,a)).status,400);
  assert.equal((await api.post('/transfers').send({sourceWalletId:a.id,destinationWalletId:b.id,amount:'1'})).status,400);
  await balances([a,'100000'],[b,'0']); assert.equal(await count('transactions',"transaction_type='transfer'"),0); await consistent();
});
test('idempotent replay and changed payload conflict', async () => {
  await setup(); const key=randomUUID(); const first=await transfer('25000',key); ok(first);
  const replay=await transfer('25000',key); assert.equal(replay.status,first.status); assert.deepEqual(replay.body,first.body);
  assert.equal((await transfer('25001',key)).status,409); await balances([a,'75000'],[b,'25000']); assert.equal(await count('transactions',"transaction_type='transfer'"),1); await consistent();
});
test('concurrent duplicate requests post exactly once', async () => {
  await setup(); const key=randomUUID(); const results=await Promise.all(Array.from({length:8},()=>transfer('25000',key)));
  results.forEach(ok); for(const r of results) assert.deepEqual(r.body,results[0].body);
  assert.equal(await count('transactions',"transaction_type='transfer'"),1); await balances([a,'75000'],[b,'25000']); await consistent();
});
test('concurrent spending cannot overspend', async () => {
  await setup(); const results=await Promise.all([transfer('60000',randomUUID(),a,b),transfer('60000',randomUUID(),a,c)]);
  assert.equal(results.filter(r=>[200,201].includes(r.status)).length,1); assert.equal(results.filter(r=>r.status===409).length,1);
  await balances([a,'40000'],[b,[200,201].includes(results[0].status)?'60000':'0'],[c,[200,201].includes(results[1].status)?'60000':'0']); await consistent();
});
test('opposing transfers preserve balances without deadlock', async () => {
  await setup(); await fund(b); const results=await Promise.all([transfer('10000',randomUUID(),a,b),transfer('10000',randomUUID(),b,a)]); results.forEach(ok); await balances([a,'100000'],[b,'100000']); await consistent();
});
test('signed deposit, concurrent duplicate event and different event for same deposit', async () => {
  const w=await wallet(); const t=await pending(w); const e=event(t);
  for(const r of await Promise.all([webhook(e),webhook(e)])) assert.equal(r.status,200);
  assert.equal((await webhook(event(t))).status,200); await balances([w,'100000']);
  assert.equal((await q('SELECT 1 FROM ledger_entries WHERE transaction_id=$1',[t.id])).rowCount,2);
  assert.equal((await q("SELECT 1 FROM outbox_events WHERE transaction_id=$1 AND event_type='deposit.completed'",[t.id])).rowCount,1); await consistent();
});
test('bad signature, amount mismatch and unknown reference never credit', async () => {
  const w=await wallet(); const t=await pending(w);
  assert.equal((await webhook(event(t),true)).status,401);
  assert.equal((await webhook(event(t,{amount:'999'}))).status,200);
  assert.equal((await webhook(event(t,{reference:'unknown-reference'}))).status,200);
  await balances([w,'0']); assert.equal(await count('ledger_entries'),0); await consistent();
});
test('transaction detail scope and header validation', async () => {
  await setup(); ok(await transfer()); const t=await posted(); const url=`/transfers/${t.id}`;
  assert.equal((await scoped(url,a)).status,200); assert.equal((await scoped(url,b)).status,200); assert.equal((await scoped(url,c)).status,404);
  assert.equal((await api.get(url)).status,400); assert.equal((await api.get(url).set('X-Customer-Id','bad')).status,400);
});
test('history pagination is complete, nonoverlapping and scoped', async () => {
  await setup(); for(let i=0;i<5;i++) ok(await transfer('1000'));
  const url=`/wallets/${a.id}/transactions`; let cursor; const ids=[];
  for(let i=0;i<10;i++) { const r=await scoped(url,a).query({limit:2,...(cursor?{cursor}:{})}); assert.equal(r.status,200); assert.ok(Array.isArray(r.body.data)); ids.push(...r.body.data.map(t=>t.id)); if(!r.body.pagination.hasMore) break; cursor=r.body.pagination.nextCursor; assert.ok(cursor); }
  const expected=(await q('SELECT id FROM transactions WHERE source_wallet_id=$1 OR destination_wallet_id=$1 ORDER BY created_at DESC,id DESC',[a.id])).rows.map(t=>t.id);
  assert.deepEqual(ids,expected); const denied=await scoped(url,c); assert.ok(denied.status===404 || (denied.status===200 && denied.body.data.length===0));
  assert.equal((await scoped(url,a).query({limit:101})).status,400); assert.equal((await scoped(url,a).query({cursor:'not-a-cursor'})).status,400);
});
test('ledger entries cannot be updated or deleted; unbalanced commit fails', async () => {
  await setup(); await assert.rejects(q('UPDATE ledger_entries SET amount=amount+1'),{code:'55000'}); await assert.rejects(q('DELETE FROM ledger_entries'),{code:'55000'});
  const client=await pool.connect(); try { await client.query('BEGIN'); await client.query("INSERT INTO transactions(reference,transaction_type,status,amount,currency,source_wallet_id,destination_wallet_id) VALUES($1,'transfer','successful',1,'NGN',$2,$3)",[randomUUID(),a.id,b.id]); await assert.rejects(client.query('COMMIT'),{code:'23514'}); } finally { await client.query('ROLLBACK'); client.release(); } await consistent();
});
test('injected outbox failure rolls back the entire transfer', async () => {
  await setup(); const key=randomUUID();
  await q(`CREATE FUNCTION test_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type='transfer.completed' THEN RAISE EXCEPTION 'injected test failure'; END IF; RETURN NEW; END; $$`);
  try { await q('CREATE TRIGGER test_fail_outbox BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION test_fail_outbox()'); const r=await transfer('25000',key); assert.equal(r.status,500); await balances([a,'100000'],[b,'0']); assert.equal(await count('transactions',"transaction_type='transfer'"),0); assert.equal(await count('idempotency_keys'),0); assert.equal(await count('outbox_events',"event_type='transfer.completed'"),0); await consistent(); }
  finally { await q('DROP TRIGGER IF EXISTS test_fail_outbox ON outbox_events'); await q('DROP FUNCTION IF EXISTS test_fail_outbox()'); }
  ok(await transfer('25000',key)); await consistent();
});
test('reconciliation detects a deliberately corrupted balance', async () => {
  await setup(); const run=()=>spawnSync(process.execPath,[path.resolve(__dirname,'../src/scripts/reconcile-wallets.js')],{env:process.env,encoding:'utf8',timeout:15000});
  const healthy=run(); assert.equal(healthy.status,0,healthy.stderr+healthy.stdout);
  await q('UPDATE wallets SET balance=balance+1 WHERE id=$1',[a.id]);
  try { const broken=run(); assert.equal(broken.status,1,broken.stderr+broken.stdout); assert.match(broken.stdout,a.id); } finally { await q('UPDATE wallets SET balance=balance-1 WHERE id=$1',[a.id]); } await consistent();
});
