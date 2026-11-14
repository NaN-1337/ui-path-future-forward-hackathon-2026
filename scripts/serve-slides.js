// Serves the presentation in slides/ as a static site (slides.bdycot.com through the tunnel). Read-only; touches
// nothing else. node scripts/serve-slides.js  (SLIDES_PORT, default 3200)
import path from 'node:path';
import express from 'express';
import { ROOT } from '../lib/env.js';

const port = Number(process.env.SLIDES_PORT || 3200);
const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(ROOT, 'slides'), { index: 'index.html', fallthrough: true }));
// The deck links ../design/uipath-design-system/ (tokens, components, fonts); from / that resolves to /design/.
app.use('/design', express.static(path.join(ROOT, 'design')));
app.use((req, res) => res.status(404).send('Not found'));
app.listen(port, '127.0.0.1', () => console.log(`Slides on http://localhost:${port}`));
