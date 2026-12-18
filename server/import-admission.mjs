// Reserve capacity before Multer allocates an in-memory upload. A disconnected
// client keeps its reservation until its server-side operation has finished.
export function importAdmission(parse,limit=3){
 let active=0;
 return (req,res,next)=>{
  if(active>=limit){res.set('Retry-After','5');res.status(503).json({title:'IMPORTS EN COURS',message:'Réessaie après la fin des imports en cours.'});return;}
  active++;let released=false,parsed=false;
  const release=()=>{if(!released){released=true;active--;}};
  req.releaseImport=release;
  req.once('aborted',()=>{if(!parsed)release();});
  parse(req,res,error=>{parsed=true;if(error){release();next(error);}else next();});
 };
}
