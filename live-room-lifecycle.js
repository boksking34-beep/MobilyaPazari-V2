'use strict';
const {ParticipantInfo_State, RoomConfiguration} = require('livekit-server-sdk');

const liveRoomPattern = /^seller-[a-zA-Z0-9-]{1,80}$/;
const departureTimeout = 5;
const emptyTimeout = 30;

function configureLiveRoom(token, room) {
  // LiveKit applies these when it creates the room. Its own room worker closes
  // the room after the last participant; application polling never deletes it.
  // Also set this on viewer/monitor tokens in case a delayed join creates a room.
  token.roomConfig = new RoomConfiguration({name:room, emptyTimeout, departureTimeout});
  return token;
}

async function liveRoomOccupants(client, room) {
  const participants = await client.listParticipants(room).catch(error => {
    // The SDK room can close after ListRooms and before ListParticipants.
    if (error.status === 404 || error.code === 'not_found') return [];
    throw error;
  });
  const active = participants.filter(participant =>
    participant.state === ParticipantInfo_State.ACTIVE &&
    !participant.permission?.hidden && !participant.identity.startsWith('monitor-'));
  const host = active.find(participant => participant.identity === 'host-' + room.slice(7));
  return {host, viewers:host ? active.length - 1 : active.length};
}

async function listLiveBroadcasts(client, describe) {
  const rooms = (await client.listRooms()).filter(room => liveRoomPattern.test(room.name));
  const broadcasts = [];
  for (let offset=0; offset<rooms.length && broadcasts.length<30; offset+=8) {
    const rows = await Promise.all(rooms.slice(offset, offset+8).map(async ({name}) => {
      const {host, viewers} = await liveRoomOccupants(client, name);
      // A live audience can stay connected after the host leaves, but a stage
      // without a host is not a public broadcast and cannot take new viewers.
      return host ? describe(name, viewers) : null;
    }));
    broadcasts.push(...rows.filter(Boolean));
  }
  return broadcasts.slice(0,30);
}

module.exports = {configureLiveRoom, liveRoomOccupants, listLiveBroadcasts, liveRoomPattern};
