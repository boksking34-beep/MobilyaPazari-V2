const assert = require('node:assert/strict');
const { test } = require('node:test');
const { TrackSource } = require('livekit-server-sdk');
const { createGuestHandler } = require('../live-guests');

const room = 'seller-1';
const broadcaster = { id: 1 };
const viewer = { id: 2 };
const otherViewer = { id: 3 };
const first = 'viewer-11111111-1111-4111-8111-111111111111';
const second = 'viewer-22222222-2222-4222-8222-222222222222';

function fixture() {
  let timestamp = 1;
  const host = { identity: 'host-1', sid: 'host-sid' };
  const guest = { identity: first, sid: 'first-sid', name: 'Üye', metadata: '{"member":"2"}', permission: {} };
  const other = { identity: second, sid: 'second-sid', metadata: '{"member":"3"}', permission: {} };
  const participants = [host, guest, other];
  const changes = [];
  const client = {
    listRooms: async () => [{ name: room }],
    listParticipants: async () => participants,
    updateParticipant: async (_room, identity, { permission }) => {
      changes.push({ identity, permission });
      participants.find(p => p.identity === identity).permission = permission;
    },
  };
  const { handle, sweep } = createGuestHandler({
    account: async req => req.user,
    body: async req => req.payload,
    service: () => client,
    now: () => timestamp,
  });
  const send = (user, action, identity = first, mode, origin = 'https://mobilya-pazari-v2.onrender.com') =>
    handle({ method: 'POST', headers: { origin }, user, payload: { room, action, identity, mode } },
      (status, data) => ({ status, data }));
  return { send, sweep, participants, host, guest, changes, client, advance: ms => { timestamp += ms; } };
}

test('requests and moderation require the authenticated participant or room owner', async () => {
  const { send, changes } = fixture();
  assert.equal((await send(null, 'request', first, 'video')).status, 401);
  assert.equal((await send(viewer, 'request', first, 'video', 'https://example.org')).status, 403);
  assert.equal((await send(otherViewer, 'request', first, 'video')).status, 403);
  assert.equal((await send(broadcaster, 'approve')).status, 409);
  assert.equal((await send(viewer, 'request', first, 'video')).status, 200);
  assert.equal((await send(viewer, 'approve')).status, 403);
  assert.equal((await send(viewer, 'list')).status, 403);
  assert.equal((await send(otherViewer, 'remove')).status, 403);
  assert.equal((await send(otherViewer, 'leave')).status, 403);
  assert.equal(changes.length, 0);
});

test('a video approval only allows camera and microphone until the host removes the guest', async () => {
  const { send, guest } = fixture();
  await send(viewer, 'request', first, 'video');
  assert.deepEqual((await send(broadcaster, 'list')).data.requests,
    [{ identity: first, name: 'Üye', mode: 'video' }]);
  assert.equal((await send(broadcaster, 'approve')).status, 200);
  assert.deepEqual(guest.permission.canPublishSources, [TrackSource.CAMERA, TrackSource.MICROPHONE]);
  assert.equal(guest.permission.canPublish, true);
  assert.equal(guest.permission.canUpdateMetadata, false);
  await send(otherViewer, 'request', second, 'audio');
  assert.equal((await send(broadcaster, 'approve', second)).status, 409);
  assert.equal((await send(broadcaster, 'remove')).status, 200);
  assert.equal(guest.permission.canPublish, false);
  assert.equal(guest.permission.canSubscribe, true);
  assert.equal(guest.permission.canPublishData, true);
  assert.equal((await send(broadcaster, 'list')).data.guest, null);
  assert.equal((await send(broadcaster, 'approve', second)).status, 200);
});

test('a voice guest is limited to microphone and can return to watching', async () => {
  const { send, guest } = fixture();
  await send(viewer, 'request', first, 'audio');
  await send(broadcaster, 'approve');
  assert.deepEqual(guest.permission.canPublishSources, [TrackSource.MICROPHONE]);
  assert.equal((await send(viewer, 'leave')).status, 200);
  assert.equal(guest.permission.canPublish, false);
});

test('expired requests and requests from a previous presenter session cannot be approved', async () => {
  const { send, advance, host } = fixture();
  await send(viewer, 'request', first, 'video');
  advance(60_001);
  assert.equal((await send(broadcaster, 'approve')).status, 409);
  await send(viewer, 'request', first, 'video');
  host.sid = 'replacement-sid';
  assert.equal((await send(broadcaster, 'approve')).status, 409);
});

test('the server revokes media when the broadcaster disconnects', async () => {
  const { send, sweep, participants, guest } = fixture();
  await send(viewer, 'request', first, 'video');
  await send(broadcaster, 'approve');
  participants.shift();
  await sweep();
  assert.equal(guest.permission.canPublish, false);
  assert.equal((await send(broadcaster, 'list')).data.guest, null);
});

test('simultaneous approval cannot enable two guests', async () => {
  const { send, client } = fixture();
  await send(viewer, 'request', first, 'video');
  await send(otherViewer, 'request', second, 'video');
  const getParticipants = client.listParticipants;
  let resume;
  client.listParticipants = async () => {
    await new Promise(resolve => { resume = resolve; });
    return getParticipants();
  };
  const approving = send(broadcaster, 'approve');
  while (!resume) await new Promise(resolve => setImmediate(resolve));
  assert.equal((await send(broadcaster, 'approve', second)).status, 409);
  resume();
  assert.equal((await approving).status, 200);
});
