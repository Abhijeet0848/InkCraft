# InkCraft Notes

Web-based **Handwritten Color Notes PDF Maker** that preserves your pasted content **100% verbatim** and generates multi-page handwritten PDF notes.

## Features

- **100% Verbatim Content**: Never rewrites or drops words — automatically colors headings, subheadings, labels, callouts, and bullets.
- **Indian & Classic Handwriting Fonts**: Includes *Kalam*, *Playpen Sans*, *Dekko*, *Bad Script*, *Marck Script*, *Edu NSW*, *Tillana*, *Amita*, and more.
- **My Handwriting Photo Studio**: Upload a photo of your `0–9`, `A–Z`, `a–z` handwriting (plain paper or printable A4 template) to write notes in your own handwriting.
- **Auto Connection Diagrams & Mind-Maps**: Automatically draws hand-sketched flowcharts, hierarchy ladders, and unit mind-maps.
- **Custom Pictures & Sketches**: Upload/paste images or draw freehand pen sketches directly onto notebook pages.
- **Zero-Dependency Multi-Page PDF Export**: Generates crisp A4 / US Letter PDFs directly in the browser (`Generate PDF`) plus vector print support (`Print`).

## Local Development

```bash
npm start
```

Open `http://localhost:3000`.

## Deploy to Vercel

1. Import `Abhijeet0848/InkCraft` in the [Vercel Dashboard](https://vercel.com/new) (or run `npx vercel --prod`).
2. `vercel.json` is pre-configured for zero-build static deployment (`outputDirectory: "."`).
