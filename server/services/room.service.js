import { supabase } from "../db/supabase.js";
import { roomModel } from "../models/room.model.js";
import { signHostToken, verifyHostToken } from "./token.service.js";
import { logger } from "../utils/logger.js";

export class RoomService {
  /**
   * Verify that a provided token is a valid host JWT for the room's current authoritative admin
   */
  static isValidHostJwtForRoom(room, roomCode, username, hostToken) {
    if (!room || !hostToken || !username) return false;
    if (!verifyHostToken(hostToken, roomCode, username)) return false;

    if (
      !room.adminUsername ||
      room.adminUsername.trim().toLowerCase() !== username.trim().toLowerCase()
    ) {
      return false;
    }

    if (room.hostToken && room.hostToken !== hostToken) {
      return false;
    }

    return true;
  }

  /**
   * Create a room in Supabase, initialize in-memory state, and mint the authoritative host JWT
   */
  static async createRoom({ roomCode, roomName, username, videoUrl }) {
    const files = [{ type: "video", url: videoUrl }];

    const { data, error } = await supabase
      .from("rooms")
      .insert([{
        roomCode,
        roomName,
        roomType: "online",
        admin: username,
        files,
      }])
      .select("*")
      .single();

    if (error) {
      return { error };
    }

    const hostToken = signHostToken({ roomCode, username });
    roomModel.create(roomCode, {
      adminUsername: username,
      hostToken,
    });

    logger.info(`[ROOM ${roomCode}] Created by "${username}" with JWT host auth`);

    return {
      room: data,
      hostToken,
    };
  }

  /**
   * Update the active video stream URL for a room in Supabase
   */
  static async updateRoomVideo({ roomCode, videoUrl }) {
    const files = [{ type: "video", url: videoUrl }];

    const { data, error } = await supabase
      .from("rooms")
      .update({ roomType: "online", files })
      .eq("roomCode", roomCode)
      .select("*")
      .maybeSingle();

    if (error || !data) {
      return { error: error?.message || "Failed to update video stream." };
    }

    return { room: data };
  }

  /**
   * Ensure an existing room is loaded into memory from Supabase
   */
  static async getOrInitRoom(roomCode) {
    if (!roomModel.has(roomCode)) {
      const { data, error } = await supabase
        .from("rooms")
        .select("admin")
        .eq("roomCode", roomCode)
        .maybeSingle();

      if (error || !data) {
        return null;
      }

      roomModel.create(roomCode, {
        adminUsername: data.admin || null,
        hostToken: null,
      });
    }

    return roomModel.get(roomCode);
  }

  /**
   * Process a user joining a room (JWT is the sole source of truth for host privileges)
   */
  static async handleUserJoin({ roomCode, username, socketId, hostToken }) {
    const room = await this.getOrInitRoom(roomCode);
    if (!room) {
      return { error: "Room not found or has ended." };
    }

    const trimmedUser = username.trim();
    const isAuthorizedHost = this.isValidHostJwtForRoom(room, roomCode, trimmedUser, hostToken);

    // 1. Check duplicate nickname
    const isNicknameTaken = roomModel.isNicknameTaken(roomCode, trimmedUser, socketId);
    if (isNicknameTaken) {
      if (isAuthorizedHost) {
        const existingSocketId = roomModel.findSocketByUsername(roomCode, trimmedUser);
        if (existingSocketId) {
          roomModel.removeMember(roomCode, existingSocketId);
        }
      } else {
        return {
          error: `The nickname "${trimmedUser}" is already taken in this room. Please choose another nickname.`,
        };
      }
    }

    // Register member in room
    roomModel.addMember(roomCode, socketId, trimmedUser);

    // 2. Authoritative Single Host Assignment (JWT-only, no username fallback)
    let isThisSocketHost = false;
    if (isAuthorizedHost) {
      room.hostToken = hostToken;
      room.adminSocketId = socketId;
      room.adminUsername = trimmedUser;
      isThisSocketHost = true;
    }

    const membersList = roomModel.getMembers(roomCode);

    return {
      success: true,
      isHost: isThisSocketHost,
      admin: room.adminUsername,
      hostToken: isThisSocketHost ? room.hostToken : null,
      membersList,
    };
  }

  /**
   * Transfer host authority to another member
   */
  static async handleHostTransfer({ roomCode, requestingSocketId, targetUsername }) {
    const room = roomModel.get(roomCode);
    if (!room) return { error: "Room not found." };

    if (requestingSocketId !== room.adminSocketId) {
      return { error: "Only the host can transfer hosting privileges." };
    }

    const targetSocketId = roomModel.findSocketByUsername(roomCode, targetUsername);
    if (!targetSocketId) {
      return { error: `Member "${targetUsername}" is no longer in the room.` };
    }

    if (targetSocketId === requestingSocketId) {
      return { error: "You are already the host." };
    }

    const canonicalTargetUsername = room.members.get(targetSocketId) || targetUsername.trim();
    const previousHost = room.adminUsername;
    const newHostJwt = signHostToken({ roomCode, username: canonicalTargetUsername });

    room.hostToken = newHostJwt;
    room.adminSocketId = targetSocketId;
    room.adminUsername = canonicalTargetUsername;

    // Persist to Supabase
    await supabase
      .from("rooms")
      .update({ admin: canonicalTargetUsername })
      .eq("roomCode", roomCode);

    logger.info(`[ROOM ${roomCode}] Host transferred from ${previousHost} to ${canonicalTargetUsername}`);

    return {
      success: true,
      previousHost,
      newHost: canonicalTargetUsername,
      targetSocketId,
      newHostToken: newHostJwt,
    };
  }

  /**
   * Kick a member from the room
   */
  static handleKickMember({ roomCode, requestingSocketId, currentUsername, targetUsername }) {
    const room = roomModel.get(roomCode);
    if (!room) return { error: "Room not found." };

    if (requestingSocketId !== room.adminSocketId) {
      return { error: "Only the host can remove members." };
    }

    if (targetUsername.trim().toLowerCase() === currentUsername?.trim().toLowerCase()) {
      return { error: "Host cannot kick themselves." };
    }

    const targetSocketId = roomModel.findSocketByUsername(roomCode, targetUsername);
    if (!targetSocketId) {
      return { error: `Member "${targetUsername}" is no longer in the room.` };
    }

    const membersList = roomModel.removeMember(roomCode, targetSocketId);
    logger.info(`[ROOM ${roomCode}] "${targetUsername}" kicked by host "${currentUsername}"`);

    return {
      success: true,
      targetSocketId,
      targetUsername,
      membersList,
    };
  }

  /**
   * Process a member leaving or disconnecting
   */
  static async handleLeave({ roomCode, socketId, isExplicit = false }) {
    const room = roomModel.get(roomCode);
    if (!room) return null;

    const wasAdmin = socketId === room.adminSocketId;
    const membersList = roomModel.removeMember(roomCode, socketId);
    const count = membersList.length;

    if (wasAdmin && isExplicit) {
      // Host explicitly ended room
      await supabase.from("rooms").delete().eq("roomCode", roomCode);
      roomModel.delete(roomCode);
      logger.info(`[ROOM ${roomCode}] Ended by host`);

      return {
        roomEnded: true,
        message: "The host ended the party.",
      };
    }

    if (wasAdmin) {
      room.adminSocketId = null; // Awaits host rejoin or transfer
    }

    if (count === 0) {
      roomModel.delete(roomCode);
      logger.info(`[ROOM ${roomCode}] Cleaned up from memory (empty)`);
    }

    return {
      roomEnded: false,
      wasAdmin,
      count,
      membersList,
    };
  }
}
