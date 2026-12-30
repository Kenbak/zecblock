'use strict';
const {datasets,compileQuery}=require('./ask-query-plan');
const coreDatasets=Object.freeze({
 blocks:Object.freeze({...datasets.blocks,view:'blocks_query'}),
 transactions:Object.freeze({...datasets.transactions,view:'transactions_query'}),
 flows:Object.freeze({...datasets.flows,view:'flows_query'}),
});
const coreCatalogue=Object.entries(coreDatasets).map(([dataset,d])=>({dataset,label:d.label,fields:d.fields,notes:d.notes}));
const coreViews=Object.freeze(['coverage','blocks','transactions','flows','blocks_query','transactions_query','flows_query','dataset_coverage','daily_query','swaps_query','addresses_query','address_activity_query','activity_daily_query','address_daily_query','flow_daily_query','supply_daily_query','issuance_query','mining_daily_query','software_daily_query','block_timing_query','issuance_daily_query','reorgs_query','orphaned_blocks_query','swap_daily_query','value_pools_daily_query','utxo_daily_query','quantum_exposure_daily_query','post_quantum_blocks_query','post_quantum_sources_query','post_quantum_transactions_query','transparent_outputs_query','transparent_inputs_query','transparent_counts_query','block_pool_changes_query','address_changes_query','post_quantum_address_changes_query']);
function compileCorePlan(input,now){if(input?.version!==2)throw Error('Core relational plan required');return compileQuery(input,now,coreDatasets,'analytics_public');}
module.exports={coreCatalogue,coreViews,compileCorePlan};
