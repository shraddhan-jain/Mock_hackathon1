const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const config = require('./src/config');
const { initSemanticModel } = require('./src/utils/textAnalysis');
const analyzeRoutes = require('./src/routes/analyze');
const healthRoutes = require('./src/routes/health');

const app = express();

// Middleware
app.use(helmet());
app.use(cors({
  origin: config.corsOrigin,
  credentials: true
}));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Routes
app.use('/analyze', analyzeRoutes);
app.use('/', healthRoutes);

// Error handling middleware
app.use((err, _req, res, _next) => {
  return res.status(err.status || 500).json({
    error: 'Internal Server Error',
    message: config.nodeEnv === 'development' ? err.message : 'An unexpected error occurred'
  });
});

app.use((_req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: 'The requested endpoint does not exist'
  });
});

app.listen(config.port, async () => {
  await initSemanticModel();
  console.log(`Server running on port ${config.port}`);
});
