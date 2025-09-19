import express from "express";
import { generateResponse } from "../controllers/apiController.js";

const router = express.Router();

// Single public endpoint
router.post("/generate-response", generateResponse);

export default router;
