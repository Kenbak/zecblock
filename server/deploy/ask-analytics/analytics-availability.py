#!/usr/bin/python3
"""Private analytics checks and existing ops destination; never query content."""
import datetime,importlib.util,json,pathlib,re,subprocess,sys,time,os,urllib.error,urllib.request
spec=importlib.util.spec_from_file_location('alerts',pathlib.Path(__file__).with_name('source-availability.py'));alerts=importlib.util.module_from_spec(spec);spec.loader.exec_module(alerts)
# Datasets research depends on. Name them instead of counting rows: a newly
# migrated dataset adds a dataset_coverage row and stays unready while it
# backfills, which must not block research. Add a dataset here only once its
# rollout is verified and it is published in lib/ask/research-catalogue.js.
REQUIRED_DATASETS=('activity_daily','address_activity','addresses','block_timing','daily','flow_daily','issuance_daily','mining_daily','orphaned_blocks','reorgs','software_daily','supply_daily','swap_daily','swaps','post_quantum_blocks','post_quantum_sources','post_quantum_transactions','transparent_inputs','transparent_outputs','quantum_exposure_daily','utxo_daily','value_pools_daily')
# feed-recovery.py blocks with copy_incomplete unless its reviewed relation list
# equals the subscribed tables; a dataset rollout that adds a table must update
# both (2026-10-31 to 11-01: recovery silently blocked after batch 1).
RECOVERY_CONFIG=pathlib.Path('/etc/zecblock-ask-recovery/config.json')
# The worker's guard (only_public_view in ask-analytics.js) refuses every query
# while ask_public_reader can read anything other than the analytics_public views
# its running build lists in coreViews (2026-11-02: a reader grant on a new view
# before the worker that lists it took all research offline, unnoticed).
WORKER_UNIT='zecblock-ask-analytics.service'
WORKER_CATALOGUE='server/api/v1/lib/ask-core-catalogue.js'
# The worker runs one small fixed query on the visitors' path and says whether it
# worked. On 2026-12-30 its memory guard refused queries while every check here
# passed, because none of them asked the worker itself.
WORKER_HEALTH='http://127.0.0.1:3015/health'
SQL="""BEGIN READ ONLY; SET LOCAL statement_timeout='2s'; SET LOCAL lock_timeout='200ms';
SELECT json_build_object('verified_at',(SELECT verified_at::text FROM analytics_public.coverage),
 'datasets',(SELECT coalesce(json_object_agg(dataset,ready IS TRUE),'{}'::json) FROM analytics_public.dataset_coverage),
 'relations',(SELECT coalesce(json_agg(n.nspname||'.'||c.relname),'[]'::json) FROM pg_subscription_rel r JOIN pg_subscription s ON s.oid=r.srsubid JOIN pg_class c ON c.oid=r.srrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE s.subname='ask_public_core_v1'),
 'reader_access',(SELECT coalesce(json_agg(json_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind::text,
   'write',pg_catalog.has_table_privilege('ask_public_reader',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR pg_catalog.has_any_column_privilege('ask_public_reader',c.oid,'INSERT,UPDATE,REFERENCES'))),'[]'::json)
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND c.relkind IN ('r','v','m','f','p')
  AND (pg_catalog.has_table_privilege('ask_public_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR pg_catalog.has_any_column_privilege('ask_public_reader',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))); ROLLBACK;"""

def dataset_errors(datasets):
    """Required datasets must exist and be ready; others are reported, never alerted."""
    if not isinstance(datasets,dict) or any(type(ready) is not bool for ready in datasets.values()):return ['datasets_unavailable'],[]
    missing=[name for name in REQUIRED_DATASETS if datasets.get(name) is not True]
    warming=sorted(name for name,ready in datasets.items() if name not in REQUIRED_DATASETS and not ready)
    return (['datasets_unavailable'] if missing else []),warming
def recovery_errors(relations,config_path=RECOVERY_CONFIG):
    """An installed recovery config must list exactly the subscribed tables."""
    if not config_path.exists():return []
    try:expected=json.loads(config_path.read_text())['expected_relations']
    except Exception:return ['recovery_config_unreadable']
    if not isinstance(relations,list) or not isinstance(expected,list) or set(expected)!=set(relations):return ['recovery_relations_drift']
    return []
def worker_views(build_dir):
    """The analytics_public views the running worker build admits (its coreViews)."""
    text=(pathlib.Path(build_dir)/WORKER_CATALOGUE).read_text()
    match=re.search(r"coreViews=Object\.freeze\(\[([^\]]*)\]\)",text)
    views=re.findall(r"'([a-z_]+)'",match.group(1)) if match else []
    if not views:raise ValueError('coreViews not found')
    return set(views)
def reader_errors(access,views):
    """Mirror the worker guard: the reader may only read the views the running build lists."""
    if not isinstance(access,list) or not views:return ['reader_guard_unverifiable']
    allowed=lambda r:r.get('schema')=='analytics_public' and r.get('kind')=='v' and r.get('name') in views and r.get('write') is False
    return [] if all(isinstance(r,dict) and allowed(r) for r in access) else ['reader_view_drift']
def worker_answer():
    """The status the worker reports, or None when it gives no usable answer."""
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        try:response=opener.open(WORKER_HEALTH,timeout=2)
        except urllib.error.HTTPError as error:response=error
        with response:return json.loads(response.read(200)).get('status')
    except Exception:return None
def query_errors(status):
    """Busy means every slot is serving a query, so queries do run."""
    if status in ('ok','busy'):return []
    return ['queries_refused_memory'] if status=='memory' else ['queries_failing']
def probe(runner=subprocess.run,config_path=RECOVERY_CONFIG,answer=worker_answer):
    errors=[];verified=None;warming=[]
    try:
        health=runner(['/usr/bin/python3','/opt/zecblock-ask-operations/host-health.py','--stage','ready'],capture_output=True,text=True,timeout=20)
        if json.loads(health.stdout).get('healthy') is not True:errors.append('analytics_health_failed')
        output=runner(['/usr/bin/psql','-X','-w','-At','-v','ON_ERROR_STOP=1','-d','ask_analytics','-c',SQL],capture_output=True,text=True,check=True,timeout=5).stdout
        data=json.loads(next(line for line in output.splitlines() if line.startswith('{')));verified=data.get('verified_at')
        dataset_failures,warming=dataset_errors(data.get('datasets'));errors.extend(dataset_failures)
        errors.extend(recovery_errors(data.get('relations'),config_path))
        worker=runner(['/usr/bin/systemctl','is-active',WORKER_UNIT],capture_output=True,text=True,timeout=3)
        if worker.returncode or worker.stdout.strip()!='active':errors.append('query_worker_unavailable')
        else:errors.extend(query_errors(answer()))
        try:
            build=runner(['/usr/bin/systemctl','show','-p','WorkingDirectory','--value',WORKER_UNIT],capture_output=True,text=True,check=True,timeout=3).stdout.strip()
            views=worker_views(build)
        except Exception:views=set()
        errors.extend(reader_errors(data.get('reader_access'),views))
    except Exception:errors=['analytics_probe_failed'];warming=[]
    return errors,verified,warming

def confirmed_probe(check=probe,sleep=time.sleep,clock=time.monotonic):
    """Probe again after a quick failure. A probe that starts just before admission
    commits reads a verification time later than its own clock, so the datasets look
    unready for a moment. A slow failure is final: a second probe could exceed the
    unit's 40 s limit."""
    started=clock();result=check()
    if not result[0] or clock()-started>=3:return result
    sleep(3);return check()

def notification_text(event,signature):
    if event=='recovery':return 'ZecBlock research data readiness restored: admission, datasets, query worker, reader guard and live query checks passed.'
    return 'ZecBlock research data readiness blocked. Checks: '+signature+'. Ask research must remain unavailable until freshness and isolation checks pass.'

def main():
    path=pathlib.Path('/var/lib/zecblock-ask-analytics-alerts/state.json');previous=json.loads(path.read_text()) if path.exists() else {}
    errors,verified,warming=confirmed_probe()
    now=time.time();state,event=alerts.transition(previous,errors,verified,now)
    if event:
        text=notification_text(event,state['signature'])
        try:alerts.telegram('sendMessage',{'text':text,'disable_web_page_preview':True},os.environ);state.update(notified='' if event=='recovery' else state['signature'],sent_at=now)
        except Exception:event='delivery_failed'
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True);temporary=path.with_suffix('.tmp');temporary.write_text(json.dumps(state));temporary.chmod(0o600);temporary.replace(path)
    print(json.dumps({'event':'analytics_health_alerts','observed_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'healthy':not state['signature'],'checks':state['signature'],'warming_datasets':warming,'notification':event}))
    return 2 if event=='delivery_failed' else 1 if state['signature'] else 0
if __name__=='__main__':
    try:sys.exit(main())
    except Exception:print(json.dumps({'event':'analytics_health_alerts','status':'configuration_unavailable'}));sys.exit(2)
