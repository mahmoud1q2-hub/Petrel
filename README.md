# Petrel – Smart CMMS

**Petrel** is a Smart Computerized Maintenance Management System (CMMS) designed to manage industrial assets, maintenance operations, work orders, and real-time machine monitoring.

The application follows the Petrel Figma design and uses the `smart_cmms` MySQL database.

## Technology Stack

- **Backend:** Node.js, Express.js, MySQL (`mysql2`)
- **Frontend:** React, Vite
- **AI Service:** Python
- **Database:** MySQL 8.0.16+
- **Real-time Communication:** Server-Sent Events (SSE)
- **Authentication:** JWT

## Installation & Setup

### Requirements

- Node.js 18+
- MySQL 8.0.16+
- Python 3.12 or 3.13 (for AI features)
- npm

### 1. Backend Setup

```bash
cd server
cp .env.example .env
```

Configure your MySQL credentials and `JWT_SECRET` in the `.env` file.

Install dependencies and initialize the database:

```bash
npm install
npm run db:init
npm run db:seed
npm run db:demo
npm run dev
```

- `db:init`: Creates the `smart_cmms` database with 40 tables using `db/schema.sql`.
- `db:seed`: Inserts basic sample data (optional).
- `db:demo`: Inserts realistic dashboard demo data, including 14 machines, alerts, spare parts, and preventive maintenance records (optional).
- `dev`: Starts the backend at `http://localhost:4000`.

### 2. Frontend Setup

Open another terminal:

```bash
cd client
npm install
npm run dev
```

The frontend will be available at:

`http://localhost:5173`

### Demo Accounts

After running `npm run db:seed`, the following accounts are available:

| Username | Password | Role / Dashboard |
|---|---|---|
| `manager` | `Manager@123` | Manager – Overview |
| `sam` | `Tech@123` | Technician – My Work |

**Security:** Change all default passwords before any real-world deployment.

---

## Bulk Asset Import (Excel / CSV)

Petrel supports importing multiple machines at once using Excel or CSV files.

The feature is available through:
- The Manager Dashboard's **Add every machine in one go** card.
- The **Import assets** button.
- The Assets page.

### How It Works

1. Open the **Assets** page.
2. Click **Import assets** (Manager access required).
3. Download the provided template or use `sample-assets-import.xlsx`, which contains 32 sample machines.
4. Upload an `.xlsx`, `.xls`, or `.csv` file.
5. Review the import preview before saving.
6. Click **Import** to confirm.

Each row is classified as:

- **New:** A new machine will be created.
- **Update:** An existing machine will be updated.
- **Skip:** The row will be ignored.
- **Error:** The row contains invalid or missing data.

No data is saved during the preview stage.

All valid rows are imported within a single database transaction. If an error occurs, the entire transaction is rolled back.

### Import Specifications

- Maximum file size: 10 MB.
- Maximum rows: 5,000.
- Only the machine `name` field is required.
- Column names are case-insensitive.

Supported columns:

`name, category, family, qr_code, status, install_date, location, operational_hours, manufacturer, model, serial_number`

Supported asset statuses:

- `operational`
- `under_maintenance`
- `out_of_service`
- `decommissioned`

Additional rules:

- Missing asset families can be created automatically, with an option to disable this behavior.
- Duplicate QR codes can be skipped or used to update existing assets.
- Supported date formats include `YYYY-MM-DD`, `DD/MM/YYYY`, and standard Excel date values.

### Implementation

- `server/src/utils/assetImporter.js`
- `server/src/routes/assets.js`
- API endpoints: `/api/assets/import/*`
- `client/src/components/ImportAssetsDialog.jsx`

---

## Application Modules & Features

Petrel provides separate interfaces and permissions for managers and technicians.

| Module | Manager | Technician |
|---|---|---|
| Overview / My Work | Full access | Full access |
| Assets | Search, create, edit, import | View only |
| Work Orders | Create, assign, update status | Update assigned work status |
| AI Predictions | View, approve, reject | View only |
| Team | Full access | No access |
| Reports (CSV) | Full access | No access |
| History | No access | Full access |

### Work Order Design

According to the database schema, every `work_order` must have exactly one source.

Work orders created through the application are automatically associated with a `maintenance_issue` record.

---

## Multi-Plant Management

Petrel supports multiple industrial plants within one platform.

Each plant maintains its own:
- Assets and machines.
- Employees and technicians.
- Spare parts.
- Maintenance records and operational data.

Users can only access data belonging to their assigned plant.

### Platform Administrator

The Platform Administrator is a global administrator who:

- Can access all registered plants.
- Can switch between plants using the sidebar.
- Can create new plants through the **Plants** page.
- Is not assigned to a specific plant.

### Other User Roles

All other users, including plant administrators, managers, and technicians, are associated with exactly one plant.

### QR Code Rules

QR codes must be globally unique across all plants because they are physically attached to machines.

### Creating a Platform Administrator

Run:

```bash
npm run create-admin -- owner "Admin@12345" "Owner Name" owner@company.com
```

Then:

1. Log in using the Platform Administrator account.
2. Open the **Plants** page.
3. Create a new plant.
4. Select the plant from the sidebar.
5. Open the **Team** page and create a plant manager account.
6. The plant manager can then add technicians.

### Migrating an Existing Database

If you have an older database, run:

```bash
npm run db:migrate
```

The migration assigns existing data to a plant named **North Plant**.

**Important:** Back up your database before running the migration.

```bash
mysqldump -u root -p smart_cmms > backup.sql
```

---

## Artificial Intelligence (AI)

Petrel integrates a dedicated Python-based AI prediction service located in the `ml-service/` directory.

The AI service runs independently at:

`http://127.0.0.1:8000`

The Node.js backend is the only component that communicates with the AI service. It is not directly accessible from external devices.

### AI Models

Petrel integrates three machine learning models:

| Model | Prediction | Input Features |
|---|---|---:|
| Engine | Probability of failure within the next 30 cycles (NASA C-MAPSS data) | 24 |
| Pump | Failure stage classification from 0 to 4 | 26 |
| Compressor | Anomaly detection | 15 |

### Running the AI Service

The `run-petrel.bat` script prepares the AI service on the first run and starts it in a separate window named **Petrel AI**.

Requirements:
- Python 3.12 or 3.13.
- Internet access for the initial environment setup.

If Python is unavailable, the main application continues to work normally, while the AI Predictions page displays an **Offline** status.

### Running Predictions

1. Open the **Assets** page.
2. Select a machine and assign an appropriate **AI model**.
3. Alternatively, specify the `ai_model` column during asset import:
   - `engine`
   - `pump`
   - `compressor`
4. Open **AI Predictions**.
5. Click **Run prediction**.
6. Provide sensor readings using one of the following methods:
   - Paste JSON data.
   - Upload a CSV or JSON file.
   - Use the latest available sensor readings.

Sensor types must match the model's expected input names, such as `Vibration_X`.

**Important:** Assign a model only when the machine's available sensors match the model's training features.

### Automated AI Scanning

The **Run AI scan** feature is available from the Overview and AI Predictions pages.

It evaluates all eligible machines that:
- Have an assigned AI model.
- Have complete sensor readings.
- Have sufficiently recent sensor data (less than 24 hours old for manual scanning).

### AI Recommendations & Approval Workflow

When an AI prediction generates an alert, Petrel creates a recommendation for managerial review.

The workflow is:

1. The AI model evaluates machine readings.
2. A prediction is generated.
3. A recommendation is created when the configured alert policy is triggered.
4. The manager reviews the recommendation.
5. The manager can **Approve** or **Reject** it.
6. When approved, a Work Order is automatically created using the recommendation as its source.

**No maintenance work order is automatically created without human approval.**

### AI Prediction Policies

The alert thresholds are configured in:

`server/src/ai/policy.js`

Current policies:

- **Engine:** Warning threshold at 0.5 and Critical threshold at 0.8.
- **Pump:** Alert when the predicted failure stage is 2 or higher.
- **Compressor:** Alert when `anomaly_score` is less than or equal to 0.

These are locally configured review policies and require confirmation against actual site operating conditions.

### Prediction Data Storage

Every AI inference is recorded in the `ai_inference` database table, including:

- Original input data.
- Original model output.
- Model version.
- UTC timestamp.

Missing input values are never automatically replaced with zeros. Requests with incomplete inputs are rejected, and the missing feature names are displayed.

Pump and Compressor models generate severity scores rather than failure probabilities. Therefore, their outputs are not stored in `failure_prediction`. Only the Engine model generates a failure probability.

The **Fill test values** button provides sample values for testing the integration only. These values are not saved.

### AI Database Migration

For existing databases:

```bash
npm run db:migrate-ai
```

The batch startup script also runs this migration automatically.

The AI service URL can be configured through `ML_URL` in `server/.env`.

Default:

`http://127.0.0.1:8000`

### AI Safety & Limitations

- AI predictions are advisory and require human review.
- The system does not directly control industrial equipment.
- Maintenance work orders require explicit managerial approval.
- Models should only be assigned to machines with compatible sensor configurations.

---

## Real-Time Machine Monitoring

Petrel includes a real-time monitoring system that continuously tracks machine conditions without requiring manual refreshes.

### 1. Sensor Data Ingestion

External sensors or gateways send readings to:

`POST /api/ingest/readings`

Authentication is handled through an API key generated from:

**Monitoring → Connect devices**

Security features:
- API keys are displayed only once.
- Only hashed API keys are stored in the database.
- Each API key is associated with a single plant.

### 2. Automatic Threshold Monitoring

Every incoming sensor reading is immediately evaluated against its configured `sensor_threshold`.

The system can generate:
- Warning alerts.
- Critical alerts.

Alerts are generated only once while the threshold remains exceeded, preventing duplicate alerts for every incoming reading.

When the sensor value returns to its normal range, the corresponding alert is automatically closed.

### 3. Automatic AI Monitoring

When new sensor readings arrive, Petrel schedules an AI evaluation after approximately two seconds.

Additional evaluations run every 60 seconds according to:

`AI_MONITOR_INTERVAL_SEC`

The system avoids unnecessary evaluations when sensor readings have not changed.

If the AI service becomes unavailable, monitoring continues and automatically retries when the service becomes available again.

### 4. Live Dashboard Updates

Petrel uses **Server-Sent Events (SSE)** to update the following interfaces without refreshing the page:

- Overview
- Monitoring
- My Work

If the connection is interrupted, the interface displays **Reconnecting...** and automatically attempts to reconnect.

### Monitoring Dashboard

The Monitoring page displays:

- Machine health status.
- Latest sensor readings.
- Open alerts.
- Latest AI prediction results.
- Recent sensor readings.

Machine statuses:

- **Normal**
- **Warning**
- **Critical**
- **No Data**

If a machine stops sending readings, its status changes to **No Data** after 10 minutes.

This timeout is configured using:

`LIVE_NO_DATA_MIN`

### Simulating Sensor Devices

Petrel includes a sensor simulator for testing without physical hardware.

Run:

```bash
simulate-petrel.bat
```

Alternatively, from the server directory:

```bash
npm run simulate
```

The simulator:
- Sends sensor readings every five seconds.
- Uses the same ingestion API as real gateways.
- Occasionally generates values above configured thresholds to demonstrate alert creation and automatic closure.

The simulator uses an API key named **Simulator**, which can be revoked from the Connect devices page.

### Live AI Monitoring Rules

The automated AI monitoring process evaluates only machines that:

- Have an assigned AI model.
- Have complete sensor readings.
- Have sensor data newer than 15 minutes.

The maximum reading age is controlled by:

`AI_LIVE_MAX_AGE_MIN`

Sensor names must exactly match the corresponding model input names.

To disable automatic AI monitoring:

```env
AI_MONITOR=off
```

### Database Considerations

The `sensor_reading` table continuously grows as new readings arrive.

For long-term production deployments, database cleanup or data archiving should be planned.

Historical alerts are linked to their corresponding sensor readings.

### Live Monitoring Database Migration

For existing databases:

```bash
npm run db:migrate-live
```

The batch startup script also runs this migration automatically.

---

## Project Structure

```text
Petrel/
├── client/              # React + Vite frontend
├── server/              # Node.js + Express backend
│   ├── src/
│   │   ├── ai/          # AI integration and policies
│   │   ├── live/        # Real-time monitoring
│   │   ├── middleware/  # Authentication and middleware
│   │   ├── routes/      # REST API routes
│   │   ├── utils/       # Utility functions
│   │   └── db.js        # Database connection
│   └── db/
│       └── schema.sql
├── ml-service/          # Python AI prediction service
├── simulate-petrel.bat  # Sensor simulation
└── run-petrel.bat       # Application startup script
```

## Security Notes

Before deploying Petrel in a real environment:

- Replace all default passwords.
- Configure strong JWT secrets.
- Never commit `.env` files or API credentials.
- Use appropriate database permissions.
- Configure secure network access.
- Back up the database before migrations.
- Validate AI model compatibility with actual machine sensors.

## Project Goal

Petrel aims to improve industrial maintenance management by combining asset management, preventive maintenance, real-time sensor monitoring, and machine learning-based predictions in one integrated platform.

**AI-assisted decisions, real-time visibility, and human-approved maintenance operations.**
