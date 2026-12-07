import { checkDbConnection, supabase } from "../db/supabase.js";
import { roomModel } from "../models/room.model.js";
import { RoomService } from "../services/room.service.js";
import { sanitizeUsername, successResponse, errorResponse } from "../utils/helpers.js";

function isValidMediaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export class RoomController {
  /**
   * Health check endpoint for Render/uptime monitors
   */
  static async getHealth(req, res) {
    const dbHealthy = await checkDbConnection();
    return successResponse(res, {
      status: "healthy",
      timestamp: new Date().toISOString(),
      database: dbHealthy ? "connected" : "degraded",
      activeRooms: roomModel.rooms.size,
    });
  }

  /**
   * Create a new room and issue a signed JWT host token
   */
  static async createRoom(req, res) {
    const username = sanitizeUsername(req.body?.username);
    const roomName = typeof req.body?.roomName === "string" ? req.body.roomName.trim().slice(0, 80) : "";
    const rawRoomCode = typeof req.body?.roomCode === "string" ? req.body.roomCode : "";
    const roomCode = rawRoomCode.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 8);
    const videoUrl = typeof req.body?.videoUrl === "string" ? req.body.videoUrl.trim() : "";

    if (!username || !roomName || !roomCode || roomCode.length < 4) {
      return errorResponse(res, "Valid username, room name, and room code are required.", 400);
    }

    if (!videoUrl || !isValidMediaUrl(videoUrl)) {
      return errorResponse(res, "A valid http(s) video URL is required.", 400);
    }

    const result = await RoomService.createRoom({
      roomCode,
      roomName,
      username,
      videoUrl,
    });

    if (result.error) {
      if (result.error.code === "23505") {
        return errorResponse(res, "Room code already taken — refresh to get a new one.", 409);
      }
      return errorResponse(res, result.error.message || "Failed to create room.", 500);
    }

    return successResponse(
      res,
      {
        room: result.room,
        hostToken: result.hostToken,
      },
      201
    );
  }

  /**
   * Get active room details from memory/database
   */
  static async getRoomDetails(req, res) {
    const rawCode = req.params.roomCode;
    const roomCode = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
    if (!roomCode) {
      return errorResponse(res, "Room code is required.", 400);
    }

    const { data, error } = await supabase
      .from("rooms")
      .select("*")
      .eq("roomCode", roomCode)
      .maybeSingle();

    if (error || !data) {
      return errorResponse(res, "Room not found.", 404);
    }

    const activeMembers = roomModel.getMembers(roomCode);

    return successResponse(res, {
      room: data,
      activeMembersCount: activeMembers.length,
      hasActiveHost: Boolean(roomModel.getAdminSocket(roomCode)),
    });
  }

  /**
   * Update active room video URL (protected by requireHostAuth JWT middleware)
   */
  static async updateVideo(req, res) {
    const roomCode = req.params.roomCode.trim().toUpperCase();
    const videoUrl = typeof req.body?.videoUrl === "string" ? req.body.videoUrl.trim() : "";

    if (!videoUrl || !isValidMediaUrl(videoUrl)) {
      return errorResponse(res, "A valid http(s) video URL is required.", 400);
    }

    const result = await RoomService.updateRoomVideo({ roomCode, videoUrl });
    if (result.error) {
      return errorResponse(res, result.error, 404);
    }

    return successResponse(res, { room: result.room });
  }
}
