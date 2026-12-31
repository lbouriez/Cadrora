import sharp from 'sharp';

// Distinct colours, sun positions and numbers let participants recognise each
// picture in a thumbnail or in the studio's list, without using client photos.
export function pilotPhoto(index) {
  // The introduction editor requires at least 2,560 px across. Keep the same composition.
  const width = index === 0 ? 2700 : 2400;
  const sky = ['#d98a69', '#7ba7b4', '#af82a3', '#9aac7a', '#d2a556'][index];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width * 2 / 3}" viewBox="0 0 2400 1600">
    <rect width="2400" height="1600" fill="${sky}"/>
    <circle cx="${index ? 175 + 400 * index : 1200}" cy="410" r="200" fill="#fff1ca"/>
    <path d="M0 1250 L800 520 L1300 970 L1950 650 L2400 1150 V1600 H0" fill="#274956"/>
    <path d="M0 1030 Q900 1470 2400 950 V1600 H0" fill="#102b38"/>
    <text x="1200" y="1390" font-family="sans-serif" text-anchor="middle"
      font-size="230" fill="white">${index || ''}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
}
