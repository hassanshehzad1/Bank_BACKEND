const router = require("express").Router();

const { authMiddleware: protect } = require("../middleware/authMiddleware");

const {
  createAccount,
  getAllAccounts,
  getAccountById,
  updateAccountStatus,
  getBalance,
} = require("../controllers/accountController");

router.post("/", protect, createAccount);
router.get("/", protect, getAllAccounts);
router.get("/:id/balance", protect, getBalance);
router.get("/:id", protect, getAccountById);
router.patch("/:id/status", protect, updateAccountStatus);

module.exports = router;
