(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.FocusErrors=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
class AppError extends Error { constructor(message,status=400){super(message);this.status=status;} }
const requireThat=(condition,message,status)=>{if(!condition)throw new AppError(message,status);};
return {AppError,requireThat};
});
