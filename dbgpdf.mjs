import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { readFileSync } from 'node:fs'
const data = new Uint8Array(readFileSync(process.argv[2]))
const doc = await pdfjs.getDocument({ data, useSystemFonts: false, disableFontFace: true }).promise
for (let i=1;i<=doc.numPages;i++){ const p=await doc.getPage(i); const c=await p.getTextContent()
 console.log('--- page', i, p.view)
 for (const it of c.items) if ('str' in it) console.log(JSON.stringify(it.str), it.transform.slice(4).map(n=>Math.round(n)), Math.round(it.height), it.hasEOL?'EOL':'')
}
