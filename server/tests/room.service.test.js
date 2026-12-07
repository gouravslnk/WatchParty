import test from "node:test";
import assert from "node:assert";
import { RoomService } from "../services/room.service.js";
import { roomModel } from "../models/room.model.js";
import { signHostToken } from "../services/token.service.js";
import { requireHostAuth } from "../middleware/auth.middleware.js";

test("RoomService: JWT is the sole source of truth for host privileges", async () => {
  const roomCode = "JWT_ONLY_1";
  const hostName = "Alex";
  const validJwt = signHostToken({ roomCode, username: hostName });

  roomModel.create(roomCode, {
    adminUsername: hostName,
    hostToken: validJwt,
  });

  // 1. Random UUID / fake token cannot claim host
  const fakeJoin = await RoomService.handleUserJoin({
    roomCode,
    username: "Imposter",
    socketId: "sock_fake",
    hostToken: "550e8400-e29b-41d4-a716-446655440000",
  });
  assert.strictEqual(fakeJoin.success, true);
  assert.strictEqual(fakeJoin.isHost, false);

  // 2. Real host with signed JWT gets host privileges
  const hostJoin = await RoomService.handleUserJoin({
    roomCode,
    username: hostName,
    socketId: "sock_host",
    hostToken: validJwt,
  });
  assert.strictEqual(hostJoin.success, true);
  assert.strictEqual(hostJoin.isHost, true);
  assert.strictEqual(hostJoin.hostToken, validJwt);

  // 3. Host disconnects accidentally -> adminSocketId becomes null
  await RoomService.handleLeave({ roomCode, socketId: "sock_host", isExplicit: false });
  assert.strictEqual(roomModel.getAdminSocket(roomCode), null);

  // 4. Loophole check: someone joining with the exact host username WITHOUT JWT must NOT become host
  const spoofJoin = await RoomService.handleUserJoin({
    roomCode,
    username: hostName,
    socketId: "sock_spoof",
    hostToken: null,
  });
  assert.strictEqual(spoofJoin.success, true);
  assert.strictEqual(spoofJoin.isHost, false, "Username-only reclaim must be blocked");

  // Clean up
  roomModel.delete(roomCode);
});

test("RoomService: transferred host invalidates previous host's JWT", async () => {
  const roomCode = "TRANSFER_1";
  const originalHost = "Alex";
  const newHost = "Jordan";
  const originalJwt = signHostToken({ roomCode, username: originalHost });

  roomModel.create(roomCode, {
    adminUsername: originalHost,
    hostToken: originalJwt,
  });

  await RoomService.handleUserJoin({
    roomCode,
    username: originalHost,
    socketId: "sock_alex",
    hostToken: originalJwt,
  });

  await RoomService.handleUserJoin({
    roomCode,
    username: newHost,
    socketId: "sock_jordan",
    hostToken: null,
  });

  // Transfer host from Alex -> Jordan
  const transfer = await RoomService.handleHostTransfer({
    roomCode,
    requestingSocketId: "sock_alex",
    targetUsername: newHost,
  });
  assert.strictEqual(transfer.success, true);
  assert.ok(transfer.newHostToken);
  assert.notStrictEqual(transfer.newHostToken, originalJwt);

  // Alex disconnects and tries to rejoin with old JWT -> must NOT become host
  await RoomService.handleLeave({ roomCode, socketId: "sock_alex", isExplicit: false });
  const alexRejoin = await RoomService.handleUserJoin({
    roomCode,
    username: originalHost,
    socketId: "sock_alex_2",
    hostToken: originalJwt,
  });
  assert.strictEqual(alexRejoin.success, true);
  assert.strictEqual(alexRejoin.isHost, false, "Old host JWT must be rejected after handover");

  roomModel.delete(roomCode);
});

test("requireHostAuth: only accepts active authoritative host JWT", async () => {
  const roomCode = "AUTH_MW_1";
  const activeJwt = signHostToken({ roomCode, username: "HostUser" });
  const staleJwt = signHostToken({ roomCode, username: "OldHost" });

  roomModel.create(roomCode, {
    adminUsername: "HostUser",
    hostToken: activeJwt,
  });

  const createMockRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.json = (data) => {
      res.body = data;
      return res;
    };
    return res;
  };

  // 1. Valid active JWT passes
  let nextCalled = false;
  await requireHostAuth(
    { headers: { authorization: `Bearer ${activeJwt}` }, params: { roomCode } },
    createMockRes(),
    () => { nextCalled = true; }
  );
  assert.strictEqual(nextCalled, true);

  // 2. Old host JWT rejected with 403
  nextCalled = false;
  const staleRes = createMockRes();
  await requireHostAuth(
    { headers: { authorization: `Bearer ${staleJwt}` }, params: { roomCode } },
    staleRes,
    () => { nextCalled = true; }
  );
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(staleRes.statusCode, 403);

  // 3. Missing token rejected with 401
  nextCalled = false;
  const missingRes = createMockRes();
  await requireHostAuth(
    { headers: {}, params: { roomCode } },
    missingRes,
    () => { nextCalled = true; }
  );
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(missingRes.statusCode, 401);

  roomModel.delete(roomCode);
});
