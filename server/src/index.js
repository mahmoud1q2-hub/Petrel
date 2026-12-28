import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import auth from './routes/auth.js';
import dashboard from './routes/dashboard.js';
import assets from './routes/assets.js';
import workOrders from './routes/workOrders.js';
import predictions from './routes/predictions.js';
import team from './routes/team.js';
import reports from './routes/reports.js';
import plants from './routes/plants.js';
import ai from './routes/ai.js';
import ingest from './routes/ingest.js';
import keys from './routes/keys.js';
import live from './routes/live.js';
import { startMonitor } from './ai/monitor.js';

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', auth);
app.use('/api/dashboard', dashboard);
app.use('/api/assets', assets);
app.use('/api/work-orders', workOrders);
app.use('/api/predictions', predictions);
app.use('/api/team', team);
app.use('/api/reports', reports);
app.use('/api/plants', plants);
app.use('/api/ai', ai);
app.use('/api/ingest', ingest);
app.use('/api/keys', keys);
app.use('/api/live', live);

app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The file is larger than 10 MB.' });
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

const port = Number(process.env.PORT || 4000);
app.listen(port, () => {
  console.log(`Petrel API running on http://localhost:${port}`);
  startMonitor();
});
