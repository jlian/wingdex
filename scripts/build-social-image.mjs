import sharp from 'sharp'

const bird = 'src/assets/images/Stellers_Jay_eating_cherries_Seattle_backyard.jpg'
const background = Buffer.from(`<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="630" fill="#f4efe5"/>
  <g fill="#243e32" font-family="Georgia, serif">
    <text x="64" y="115" font-size="38">WingDex</text>
    <text x="64" y="265" font-size="70">Bird photos in.</text>
    <text x="64" y="350" font-size="70" font-style="italic">Life list out.</text>
    <text x="64" y="480" font-size="25">Free bird ID. Outings. Sighting history.</text>
  </g>
</svg>`)
await sharp(background).composite([{
  input: await sharp(bird).rotate().resize(420, 630, { fit: 'cover' }).toBuffer(),
  left: 780,
  top: 0,
}]).png().toFile('public/social.png')
