# Smart CMMS local backend

Use Python 3.13 with requirements-api.txt from the project root. Start these commands in separate PowerShell sessions when the services are stopped.

```powershell
python -m uvicorn src.api:app --host 127.0.0.1 --port 8000 --workers 1
python -m uvicorn backend.app:create_app --factory --host 127.0.0.1 --port 8100
```

Visit http://127.0.0.1:8100/docs and use Authorize with the private key from .cmms/api.key. For automation, set CMMS_API_KEY before starting the backend to override the generated key. CMMS_ML_URL sets the trusted upstream address. Keep both servers on loopback. The ML service itself has no authentication. Do not embed the key in client-side web code or share the .cmms directory.

GET /health checks the database and upstream service. All /api requests require X-API-Key. The following example creates a real registry entry. Replace the example ID and name before use.

```powershell
$base = "http://127.0.0.1:8100/api"
$headers = @{"X-API-Key"=(Get-Content .cmms/api.key -Raw).Trim()}
$asset = @{equipment_id="P-01"; equipment_type="pump"; name="Feed pump"}
Invoke-RestMethod "$base/equipment" -Headers $headers -Method Post -ContentType application/json -Body ($asset | ConvertTo-Json)
(Invoke-RestMethod "$base/models" -Headers $headers).pump.features
```

POST /api/predictions takes equipment_id, sensor_data and optional observed_at. The backend resolves the machine type from the registry. Use the exact feature names from GET /api/models or the corresponding ordered array. See ../API.md for units and pump history requirements. Send a JSON reading from a local file with the following command.

```powershell
Invoke-RestMethod "$base/predictions" -Headers $headers -Method Post -ContentType application/json -InFile reading.json
Invoke-RestMethod "$base/equipment/P-01/predictions?limit=10" -Headers $headers
```

POST /api/predictions/batch takes an items array of 1 to 100 readings and returns records in request order. GET /api/equipment lists registered machines. History is newest first by insertion ID. Use before_id for older pages. The .cmms/cmms.sqlite3 file persists input readings, observation times, UTC save times and model responses including version hashes. Back it up separately.

SQLite commits each batch together. ML history lives in another process and cannot roll back if a later database write fails. Check history before retrying an ambiguous timeout because duplicate writes are possible. A 401 indicates failed authentication, 404 unknown equipment, 409 duplicate registration or stale candidate reading, 422 invalid data, and 502/503/504 upstream problems.

Run isolated integration tests from the project root with python -m unittest discover -s tests -p test_backend.py. They use temporary ports and storage.

## Maintenance and work orders

New predictions include a recommendation. Its work_order_id is null for routine monitoring. Earlier predictions remain unchanged. Each alert creates a pending review or links to the equipment's existing active order. A stronger alert raises priority and can shorten the due time. Routine readings never close an order. The backend does not control equipment or send notifications.

GET /api/maintenance/thresholds returns the site-wide settings. PUT the full JSON object to replace them. Omitted fields revert to defaults. Changes affect future predictions only. Initial values are local review policies, pending site validation.

- Engine alerts start at risk 0.50 with high priority and become critical at 0.80.
- Pump alerts start at stage 2. Stages 1 and 2 are medium when enabled, 3 high and 4 critical.
- Compressor alerts require an anomaly and a decision score at or below 0.0. These receive high priority. Lower the cutoff to filter weaker anomalies.
- Review deadlines are 24 hours for medium, 4 hours for high and 1 hour for critical. All are UTC. Use the backend recommendation for queue decisions. Raw ML output is preserved separately.

GET /api/work-orders supports equipment_id, status, priority, limit and offset. GET /api/work-orders/{oid} returns the order, event log and linked prediction count. GET /api/equipment/{equipment_id}/maintenance returns recommendations with the threshold snapshot and current feedback. Paginate with limit and before_id using prediction_id.

Send each example below as a separate POST to /api/work-orders/{oid}/actions, in sequence, using an actual order ID. Replace the example names and findings.

```json
{"action":"assign","actor":"Planner","technician":"Tech-01"}
```
```json
{"action":"approve","actor":"Tech-01"}
```
```json
{"action":"start","actor":"Tech-01"}
```
```json
{"action":"complete","actor":"Tech-01","notes":"Inspection recorded in shift log","outcome":"inconclusive"}
```

Completion outcomes are fault_confirmed, false_alarm and inconclusive. An assigned technician can reject before starting by sending action reject with actor and notes. Reassignment before starting resets approval. Closing an order allows the next alert to create a new one. The API checks the submitted actor against the assigned name. Anyone holding the shared key can supply any name, so this is a local workflow check only. Use individual authenticated accounts and role permissions before multi-user deployment.

