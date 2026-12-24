
const walletService = require("./wallet.service");

async function createWallet(req, res, next) {
  try {
    const wallet = await walletService.createWallet(
      req.body.customerId
    );

    return res.status(201).json({
      success: true,
      message: "Wallet created successfully",
      data: wallet,
    });

  } catch (error) {
    next(error);
  }
}

async function getWallet(req, res, next) {
  try {
    const wallet = await walletService.getWallet(
      req.params.id
    );

    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: "Wallet not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: wallet,
    });

  } catch (error) {
    next(error);
  }
}

async function getWalletBalance(req, res, next) {
  try {
    const wallet = await walletService.getWalletBalance(
      req.params.id
    );

    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: "Wallet not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: wallet,
    });

  } catch (error) {
    next(error);
  }
}

module.exports = {
  createWallet,
  getWallet,
  getWalletBalance,
};
