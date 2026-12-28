# Smart CMMS ML handoff

Start here. Run the prediction service as a private HTTP dependency of your backend. No training data, database, API key or retraining is required. Use Python 3.13 and the pinned scikit-learn 1.6.1 runtime. Only load trusted pickle files. Check SHA256SUMS against files before loading them.

## Start from the extracted directory

Windows PowerShell

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-api.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe -m uvicorn src.api:app --host 127.0.0.1 --port 8000 --workers 1
```

Linux or macOS

```sh
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-api.txt
python -m unittest discover -s tests -v
python -m uvicorn src.api:app --host 127.0.0.1 --port 8000 --workers 1
```

Open http://127.0.0.1:8000/docs or import openapi.json into your API client. From a second terminal in this folder run the following commands. Use curl.exe in Windows PowerShell.

```sh
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/models
curl -H "Content-Type: application/json" --data-binary "@examples/engine.json" http://127.0.0.1:8000/predict
curl -H "Content-Type: application/json" --data-binary "@examples/batch.json" http://127.0.0.1:8000/batch-predict
```

## Integration checklist

1. Configure the backend ML base URL. Keep port 8000 private. The ML API has no authentication. Handle user authentication, permissions, retries and storage in the backend.
2. Map sensor names using GET /models. Engine expects 24 values, pump 26 and compressor 15. Use raw training units and verify site sensor mapping before operational use. Do not substitute zeros for missing readings. The examples use synthetic values for HTTP testing only.
3. Send one reading to POST /predict or up to 100 ordered items to POST /batch-predict. See examples/batch_response.json for response fields. Save equipment_id, observed_at, input, prediction, model_version and a UTC receipt time. See API.md for errors and timing requirements.
4. Treat alerts as advisory. The engine predicts failure within 30 cycles. The pump classifies stages 0 through 4. Compressor anomaly scores are not failure probabilities. Review models/artifacts/metrics.json and metadata.json for evaluation details.
5. The default pump baseline has 33.95% critical precision and 74.07% recall on the project test split. The optional five-reading candidate was tested on a single critical episode. Keep it experimental pending independent validation. See pump_candidate.json in models/artifacts and API.md.

## Optional reference implementation

The backend directory illustrates equipment registration, HTTP integration, SQLite history, recommendations and work orders. Skip this service if integrating with an existing backend. See backend/README.md to run it locally on port 8100. It generates its own private .cmms folder. Never redistribute that directory. The shared key is for local testing and does not authenticate individual technicians.
