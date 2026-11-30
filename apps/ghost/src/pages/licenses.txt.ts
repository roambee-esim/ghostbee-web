/**
 * /licenses.txt: third-party notices for what ghostbee.io ships (fonts, icons, coin marks).
 * Generated at build time from the vendored sources, so the notice never drifts from the data.
 */
import { TABLER_LICENSE } from '@ghostbee/icons/tabler';

const TEXT = `ghostbee.io third-party notices
================================

Fonts: Tektur, JetBrains Mono and Inter, SIL Open Font License 1.1
  /fonts/OFL-Tektur.txt, /fonts/OFL-JetBrainsMono.txt, /fonts/OFL-Inter.txt

Icons
-----
${TABLER_LICENSE}

Coin and network marks
----------------------
Simple Icons (https://simpleicons.org), CC0 1.0.
web3icons (https://web3icons.io), MIT License, Copyright (c) 0xa3k5.
The marks are trademarks of their owners. They are shown monochrome and unaltered, only to
identify the coin or network.
`;

export const GET = () =>
  new Response(TEXT, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
