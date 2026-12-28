# Smart CMMS prediction API

Run from the project root in PowerShell with Python 3.13.  For a fresh environment run python -m pip install -r requirements-api.txt first.

```powershell
$python = "python"
& $python -m uvicorn src.api:app --host 127.0.0.1 --port 8000 --workers 1
```

Open http://127.0.0.1:8000/docs for interactive requests. GET /openapi.json provides the backend contract. GET /health returns readiness after all three models load. GET /models lists feature order, training dates and version hashes. Load only trusted local model files.

## Single prediction

Send POST /predict with equipment_type, equipment_id and sensor_data. Alternatively send POST /predict/engine, /predict/pump or /predict/compressor and omit equipment_type. Use one reading per request with all named features or a numeric array in the exact order from /models. Values must use the original training units.

This PowerShell smoke test uses synthetic values for transport testing only.

```powershell
$base = "http://127.0.0.1:8000"
$models = Invoke-RestMethod "$base/models"
$row = @{}
foreach ($name in $models.engine.features) { $row[$name] = 1.0 }
$body = @{equipment_id="E-01"; sensor_data=$row} | ConvertTo-Json
Invoke-RestMethod "$base/predict/engine" -Method Post -ContentType application/json -Body $body
```

POST /batch-predict accepts an object with an items array of 1 to 100 /predict bodies. Results follow input order. Invalid input returns 422. Failed batches leave history unchanged.

Engine risk_score estimates the probability of reaching failure within 30 cycles. Pump risk_score is a severity mapping. Compressor anomaly_score below zero indicates an anomaly. These scores are not interchangeable. The response timestamp is local inference time. Recommendations are advisory. No work orders are created.

## Optional pump candidate

Set $env:CMMS_PUMP_CANDIDATE = "1" before launch to enable the experimental rule. The default is the saved baseline. Send observed_at as an ISO 8601 timestamp including timezone on every candidate pump request, for example 2026-01-01T12:00:00Z. Use distinct IDs per pump. The fifth consecutive 1 Hz reading activates the rule. Check model_used, history_count and model_version for fallback. Duplicate or older readings return 409. Any interval other than one second resets the window. Only one failure episode has been evaluated.

Keep one worker. In-memory history resets on restart and evicts the least recently used pump beyond 1024 IDs. The service has no authentication or persistent prediction storage. Keep it on loopback until the backend supplies access controls.

Run HTTP integration tests with the same interpreter.

```powershell
& $python -m unittest discover -s tests -p test_api.py -v
```

