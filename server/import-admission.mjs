// Reserve capacity before Multer allocates an in-memory upload. A disconnected
// client keeps its reservation until its server-side operation has finished.
// Do not close the socket mid-upload: a client still writing a large body
// otherwise sees EPIPE/ECONNRESET instead of the rejection. Discard streamed
// chunks without allocating a Multer buffer or entering the calculation queue.
function refuseBusy(req, res, maxBytes) {
  const reply = () => {
    if (res.writableEnded || res.destroyed) return;
    res.set('Retry-After', '5');
    res.status(503).json({
      title: 'IMPORTS EN COURS',
      message: 'Plusieurs imports sont en cours. Ce fichier n’a pas été traité.',
      action: 'Attends la fin des imports puis relance manuellement. Aucun réessai automatique.',
    });
  };
  if (!req.readable || Number(req.headers['content-length']) > maxBytes) return reply();
  let bytes = 0;
  req.once('end', reply);
  req.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > maxBytes && !res.writableEnded) reply();
  });
}

export function importAdmission(parse,limit=3,maxBytes=21*1024*1024){
 let active=0;
 return (req,res,next)=>{
  if(active>=limit) return refuseBusy(req, res, maxBytes);
  active++;let released=false,parsed=false;
  const release=()=>{if(!released){released=true;active--;}};
  req.releaseImport=release;
  req.once('aborted',()=>{if(!parsed)release();});
  parse(req,res,error=>{parsed=true;if(error){release();next(error);}else next();});
 };
}
