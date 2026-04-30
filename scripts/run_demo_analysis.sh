#!/usr/bin/env bash
set -euo pipefail

python3 - << 'PY'
import json
import time
from urllib import request

BASE='http://127.0.0.1:8000'

region_payload={
  "name":"Guided Demo Vineyard",
  "polygon":[[22.649,37.796],[22.653,37.796],[22.653,37.799],[22.649,37.799],[22.649,37.796]],
  "metadata":{"cultivar":"Agiorgitiko","irrigation":"drip","notes":"guided run"}
}

def post(path,payload):
  req=request.Request(BASE+path,data=json.dumps(payload).encode(),headers={"Content-Type":"application/json"},method='POST')
  return json.loads(request.urlopen(req,timeout=30).read().decode())

def get(path):
  return json.loads(request.urlopen(BASE+path,timeout=30).read().decode())

region=post('/api/v1/regions',region_payload)
job=post('/api/v1/analysis-jobs',{
  "region_id":region["id"],
  "start_date":"2025-04-01",
  "end_date":"2025-09-30",
  "options":{}
})
job_id=job['id']

for _ in range(90):
  s=get(f'/api/v1/analysis-jobs/{job_id}')
  if s['status'] in ('completed','failed'):
    break
  time.sleep(1)
else:
  raise RuntimeError('Timed out waiting for analysis job')

if s['status']!='completed':
  raise RuntimeError(f"Job failed: {s}")

res=get(f'/api/v1/analysis-jobs/{job_id}/results')['result']

print(json.dumps({
  'region_id': region['id'],
  'job_id': job_id,
  'status': s['status'],
  'confidence': res['confidence'],
  'summary': res['forecast_profile']['summary'],
  'caveats': res['caveats'],
}, indent=2))
PY
