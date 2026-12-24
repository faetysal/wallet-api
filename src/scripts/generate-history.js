// Place in src/scripts/generate-history.js. Run only against a disposable database.
require('dotenv').config();
const { Pool } = require('pg');
const { randomUUID, randomInt } = require('node:crypto');
const assert = require('node:assert/strict');
const url = process.env.HISTORY_DATABASE_URL;
if (!url || new URL(url).pathname !== '/wallet_history') throw new Error('Set HISTORY_DATABASE_URL to a disposable wallet_history database');
const pool = new Pool({ connectionString: url });
const count = Number(process.argv[2] || 100000);
const N = 1000;
const pick = n => randomInt(n);
const run = randomUUID();
const names = ['Ada','Tunde','Amina','Chidi','Bola','Fatima','Emeka','Zainab'];
const surnames = ['Okafor','Adeyemi','Bello','Eze','Balogun','Yusuf'];
const descriptions = ['Groceries','Transport','Family support','Lunch','Utility payment','Shared expenses','Shopping'];
async function main() {
  assert(Number.isSafeInteger(count) && count >= 100000 && count <= 1000000);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT pg_advisory_xact_lock(hashtext('history-generator'))");
    const db = await c.query('SELECT current_database() AS name');
    assert.equal(db.rows[0].name, 'wallet_history');
    // Refuse to mix generated history with existing financial data.
    await c.query('LOCK TABLE customers, wallets, ledger_accounts, transactions, ledger_entries, payment_events, outbox_events, idempotency_keys IN SHARE ROW EXCLUSIVE MODE');
    for (const table of ['customers','wallets','ledger_accounts','transactions','ledger_entries','payment_events','outbox_events','idempotency_keys']) {
      assert.equal((await c.query(`SELECT EXISTS(SELECT 1 FROM ${table}) AS present`)).rows[0].present, false, `${table} must be empty`);
    }
    async function insert(table, columns, rows) {
      if (!rows.length) return;
      const args = rows.flat();
      const values = rows.map((r,i) => '('+r.map((_,j)=>`$${i*columns.length+j+1}`).join(',')+')').join(',');
      await c.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${values}`, args);
    }
    const start = Date.now()-180*86400000;
    const wallets = Array.from({length:N},()=>({id:randomUUID(), customer:randomUUID(), account:randomUUID(), balance:0n}));
    const clearing = randomUUID();
    const opened = new Date(start-86400000);
    await insert('customers',['id','email','first_name','last_name','status','created_at','updated_at'],wallets.map((w,i)=>[w.customer,`history-${i}@example.test`,names[pick(names.length)],surnames[pick(surnames.length)],'active',opened,opened]));
    await insert('ledger_accounts',['id','account_type','currency'],[[clearing,'external_clearing','NGN'],...wallets.map(w=>[w.account,'customer_wallet','NGN'])]);
    await insert('wallets',['id','customer_id','ledger_account_id','currency','balance','status','created_at','updated_at'],wallets.map(w=>[w.id,w.customer,w.account,'NGN','0','active',opened,opened]));
    let deposits=0, transfers=0, failed=0;
    for(let offset=0;offset<count;offset+=500){
      const tx=[], entries=[], events=[], outbox=[];
      for(let i=offset;i<Math.min(count,offset+500);i++){
        const date=new Date(start+Math.floor(i*179*86400000/count));
        const a=wallets[i<N?i:pick(N)];
        let b=wallets[pick(N-1)]; if(b===a)b=wallets[N-1];
        const deposit=i<N || pick(100)<18;
        const amount=BigInt(deposit?randomInt(50000,5000001):randomInt(10000,300001));
        const ok=deposit || (a.balance>=amount && pick(100)>=3);
        const id=randomUUID(), reference=`${deposit?'DEP':'TRF'}-${run}-${i}`;
        const dest=deposit?a:b;
        const type=deposit?'deposit':'transfer';
        tx.push([id,reference,type,ok?'successful':'failed',amount.toString(),'NGN',deposit?null:a.id,dest.id,deposit?'Wallet top-up':descriptions[pick(descriptions.length)],date,date]);
        if(!ok){failed++;continue;}
        if(deposit){deposits++;}else{transfers++;a.balance-=amount;}
        dest.balance+=amount;
        entries.push([randomUUID(),id,deposit?clearing:a.account,'debit',amount.toString(),date],[randomUUID(),id,dest.account,'credit',amount.toString(),date]);
        if(deposit){const eid=`evt-${run}-${i}`;events.push(['paymentx',eid,'payment.successful',id,JSON.stringify({event_id:eid,event_type:'payment.successful',data:{reference,amount:amount.toString(),currency:'NGN',status:'successful'}}),'processed',date,date]);}
        outbox.push([id,`${type}.completed`,JSON.stringify({transactionId:id,reference,amount:amount.toString(),currency:'NGN'}),'processed',date,date,date]);
      }
      await insert('transactions',['id','reference','transaction_type','status','amount','currency','source_wallet_id','destination_wallet_id','description','created_at','updated_at'],tx);
      await insert('ledger_entries',['id','transaction_id','ledger_account_id','entry_type','amount','created_at'],entries);
      await insert('payment_events',['provider','provider_event_id','event_type','transaction_id','payload','processing_status','received_at','processed_at'],events);
      await insert('outbox_events',['transaction_id','event_type','payload','status','available_at','created_at','processed_at'],outbox);
    }
    await c.query('UPDATE wallets w SET balance=v.balance, updated_at=now() FROM unnest($1::uuid[], $2::bigint[]) AS v(id,balance) WHERE w.id=v.id',[wallets.map(w=>w.id),wallets.map(w=>w.balance.toString())]);
    const bad=await c.query(`SELECT w.id FROM wallets w LEFT JOIN ledger_entries l ON l.ledger_account_id=w.ledger_account_id GROUP BY w.id,w.balance HAVING w.balance<>COALESCE(SUM(CASE WHEN l.entry_type='credit' THEN l.amount ELSE -l.amount END),0)`);
    assert.equal(bad.rowCount,0);
    const invalid=await c.query(`SELECT t.id FROM transactions t LEFT JOIN ledger_entries l ON l.transaction_id=t.id GROUP BY t.id,t.status,t.amount HAVING (t.status='successful' AND (count(l.id)<>2 OR COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='debit'),0)<>t.amount OR COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='credit'),0)<>t.amount)) OR (t.status='failed' AND count(l.id)<>0)`);
    assert.equal(invalid.rowCount,0);
    await c.query('COMMIT');
    console.log({transactions:count,customers:N,wallets:N,deposits,transfers,failed,ledgerEntries:2*(deposits+transfers)});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
