const express = require("express");
const router = express.Router();
const { verifyTokenAndAdmin } = require("../Controllers/VerifyToken");
const controller = require("../Controllers/AdminReports.Controllers");

router.use(verifyTokenAndAdmin);
router.get("/summary", controller.summary);
router.get("/waste", controller.waste);
router.get("/shops", controller.shops);

module.exports = router;
