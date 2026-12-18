import {monitorEventLoopDelay} from 'node:perf_hooks';
if(process.env.STEF_PERFORMANCE_PROFILE==='1'){
 const histogram=monitorEventLoopDelay({resolution:20});histogram.enable();
 setInterval(()=>{
  console.log('V2_EVENT_LOOP_PROFILE '+JSON.stringify({maxMs:histogram.max/1e6,p99Ms:histogram.percentile(99)/1e6,rssBytes:process.memoryUsage().rss}));
  histogram.reset();
 },10000).unref();
}
