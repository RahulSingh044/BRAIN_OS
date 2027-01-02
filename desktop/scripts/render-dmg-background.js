import sharp from "sharp";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../public/installer/dmg-background.svg", import.meta.url));
const output = fileURLToPath(new URL("../public/installer/dmg-background.png", import.meta.url));

await sharp(source).png().toFile(output);
