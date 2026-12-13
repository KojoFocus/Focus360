class AppError extends Error { constructor(message,status=400){super(message);this.status=status;} }
const requireThat=(condition,message,status)=>{if(!condition)throw new AppError(message,status);};
module.exports={AppError,requireThat};
