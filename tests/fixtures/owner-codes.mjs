/**
 * An owner has no session without codes at sign-in, and the session names the device it was made on
 * (lib/server/sign-in-codes.ts). For a test that is about something else: codes on, and one trusted laptop. The secret is
 * not a real one, so nothing here can answer a code.
 */
export const laptopOf = (userId) => `dev_${userId}`;

export async function withCodes(client, userId) {
  await client.query(`INSERT INTO sign_in_codes (user_id, app_secret, on_at, created_at, updated_at) VALUES ($1, 'not a secret', now(), now(), now())`, [userId]);
  await client.query(
    `INSERT INTO sign_in_devices (id, user_id, token_hash, name, kind, trusted, last_seen_at, created_at) VALUES ($1, $2, $1, 'Laptop', 'computer', true, now(), now())`,
    [laptopOf(userId), userId],
  );
}
