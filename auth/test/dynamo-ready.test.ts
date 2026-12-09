import { expect, it } from 'vitest';
import { startDynamo } from './support/dynamo';
import { bodyOf, makeWorld } from './support/world';

it('waits for a new table to be ACTIVE before the first OAuth client registration', async () => {
  // Make the asynchronous activation window deterministic instead of relying
  // on CI load to expose dynalite's createTableMs: 0 timer race.
  const dynamo = await startDynamo({ createTableMs: 100 });
  try {
    const world = makeWorld(await dynamo.newStore());
    const response = await world.call('POST', '/api/auth/register', {
      json: { client_name: 'Muse', redirect_uris: ['https://muse.example/oauth/callback'] },
    });
    expect(response.status).toBe(201);
    const clientId = String(bodyOf(response).client_id);
    expect(
      await world.store.getClient(clientId, Math.floor(world.deps.now().getTime() / 1000)),
    ).toBeDefined();
  } finally {
    await dynamo.stop();
  }
});
