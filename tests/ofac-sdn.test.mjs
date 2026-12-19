/**
 * lib/compliance/ofac-sdn.ts: reading OFAC's SDN list. The list here is made
 * up in OFAC's format; the addresses are not real listings.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OfacListError, parseSdnList, sanctionsKey } from '../lib/compliance/ofac-sdn.ts';

const entry = (uid, name, ids) => `
  <sdnEntry>
    <uid>${uid}</uid>
    <lastName>${name}</lastName>
    <sdnType>Entity</sdnType>
    <idList>${ids.map(([type, number], i) => `
      <id><uid>${uid}${i}</uid><idType>${type}</idType><idNumber>${number}</idNumber></id>`).join('')}
    </idList>
  </sdnEntry>`;

const list = (entries, { date = '12/18/2026', count = entries.length } = {}) => `<?xml version="1.0" standalone="yes"?>
<sdnList xmlns="https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/XML">
  <publshInformation>
    <Publish_Date>${date}</Publish_Date>
    <Record_Count>${count}</Record_Count>
  </publshInformation>${entries.join('')}
</sdnList>`;

const TRON = 'TQ5NMqJjhpQGK7YJbESKtNCo86PJ89ujio';
const ETH = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const SOL = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

test('the digital-currency addresses are read with their coin and the listed name; other identifiers are left out', () => {
  const parsed = parseSdnList(list([
    entry('100', 'EXAMPLE GROUP &amp; CO', [['Digital Currency Address - TRX', TRON], ['Passport', 'X123'], ['Digital Currency Address - ETH', ETH]]),
    entry('200', 'NO ADDRESSES LLC', [['Registration Number', '42']]),
    entry('300', 'ANOTHER', [['Digital Currency Address - SOL', SOL], ['Digital Currency Address - USDT', TRON]]),
  ]));
  assert.equal(parsed.publishedOn, '2026-12-18');
  assert.equal(parsed.recordCount, 3);
  assert.deepEqual(parsed.addresses.map((a) => [a.coin, a.address, a.entryUid, a.name]), [
    ['TRX', TRON, '100', 'EXAMPLE GROUP & CO'],
    ['ETH', ETH, '100', 'EXAMPLE GROUP & CO'],
    ['SOL', SOL, '300', 'ANOTHER'],
  ], 'one address listed under two coins is kept once');
  assert.equal(parsed.addresses[1].key, ETH.toLowerCase());
});

test('addresses are compared the way their chain spells them', () => {
  assert.equal(sanctionsKey(` ${ETH} `), ETH.toLowerCase(), 'hex: any letter case');
  assert.equal(sanctionsKey('BC1QXY2KGDYGJRSQTZQ2N0YRF2493P83KKFJHX0WLH'), 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', 'bech32: any letter case');
  assert.equal(sanctionsKey(TRON), TRON, 'base58 is case-sensitive: kept exactly');
  assert.notEqual(sanctionsKey(TRON.toLowerCase()), TRON);
});

test('a download that is not a whole list is refused, so it never replaces a good one', () => {
  const one = [entry('1', 'A', [['Digital Currency Address - TRX', TRON]])];
  assert.throws(() => parseSdnList(list(one, { date: '2026-12-18' })), (e) => e instanceof OfacListError && e.code === 'bad_list');
  assert.throws(() => parseSdnList(list(one, { count: 2 })), OfacListError, 'cut off part way');
  assert.throws(() => parseSdnList(list([entry('1', 'A', [['Passport', 'X']])])), OfacListError, 'no addresses at all');
  assert.throws(() => parseSdnList('<html>Service unavailable</html>'), OfacListError);
});
