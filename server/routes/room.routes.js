import { Router } from "express";
import { RoomController } from "../controllers/room.controller.js";
import { requireHostAuth } from "../middleware/auth.middleware.js";

const router = Router();

// Health check
router.get("/health", RoomController.getHealth);

// Room lifecycle endpoints (all DB writes gated through Express + JWT auth)
router.post("/rooms", RoomController.createRoom);
router.get("/rooms/:roomCode", RoomController.getRoomDetails);
router.put("/rooms/:roomCode/video", requireHostAuth, RoomController.updateVideo);

export default router;
