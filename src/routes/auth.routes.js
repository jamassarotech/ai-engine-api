const express = require("express");
const authController = require("../controllers/auth.controller");
const { requireSession } = require("../middleware/sessionAuth");

const router = express.Router();

// POST /api/auth/magic-link  { email }            -> 202, emails a single-use sign-in link
router.post("/magic-link", authController.requestLink);
// POST /api/auth/verify      { token, anonymousUserId? } -> { sessionToken, user }
router.post("/verify", authController.verify);
// GET  /api/auth/me          (Authorization: Bearer <sessionToken>) -> { user }
router.get("/me", requireSession, authController.me);
// POST /api/auth/sign-out    (Authorization: Bearer <sessionToken>) -> 204
router.post("/sign-out", requireSession, authController.signOut);

module.exports = router;
