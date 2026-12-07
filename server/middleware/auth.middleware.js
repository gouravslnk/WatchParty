import { decodeVerifiedHostToken } from "../services/token.service.js";
import { roomModel } from "../models/room.model.js";
import { supabase } from "../db/supabase.js";
import { errorResponse } from "../utils/helpers.js";

/**
 * Express middleware to verify host JWT token and confirm active host ownership on protected HTTP routes
 */
export async function requireHostAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : null;
  const rawRoomCode = req.params.roomCode || req.body?.roomCode;
  const roomCode = typeof rawRoomCode === "string" ? rawRoomCode.trim().toUpperCase() : "";

  if (!token || !roomCode) {
    return errorResponse(res, "Missing host authorization token or room code.", 401);
  }

  const decoded = decodeVerifiedHostToken(token, roomCode);
  if (!decoded) {
    return errorResponse(res, "Invalid or expired host authorization.", 403);
  }

  // Confirm the token belongs to the current authoritative host (prevents reuse after host handover)
  const memoryRoom = roomModel.get(roomCode);
  let currentAdmin = memoryRoom?.adminUsername || null;

  if (!currentAdmin) {
    const { data, error } = await supabase
      .from("rooms")
      .select("admin")
      .eq("roomCode", roomCode)
      .maybeSingle();

    if (error || !data) {
      return errorResponse(res, "Room not found.", 404);
    }
    currentAdmin = data.admin;
  }

  if (!currentAdmin || currentAdmin.trim().toLowerCase() !== decoded.username.trim().toLowerCase()) {
    return errorResponse(res, "Host privileges have been transferred or revoked.", 403);
  }

  if (memoryRoom?.hostToken && memoryRoom.hostToken !== token) {
    return errorResponse(res, "Host token is no longer active.", 403);
  }

  req.hostAuth = decoded;
  next();
}
