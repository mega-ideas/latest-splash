-- Continue with Microsoft (Sky, 26 Dec 2026). A sign-in with Google or
-- Microsoft is recorded in wallet_identities, so the same person is recognised
-- next time and anyone else is refused. A Google sign-in also has a Sui
-- address. A Microsoft one has none: Sui's zkLogin takes Microsoft on devnet
-- only, so an address made from it could never sign on mainnet. Nothing here
-- changes the addresses already stored.
ALTER TABLE "wallet_identities" ALTER COLUMN "sui_address" DROP NOT NULL;
