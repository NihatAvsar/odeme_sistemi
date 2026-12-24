import { env } from '../config/env.js';
import type { NextFunction, Request, Response } from 'express';

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('cross-origin-resource-policy', 'same-site');
  next();
}

export function secureTransport(req:Request,res:Response,next:NextFunction){
  if(env.isProduction && req.path.startsWith('/api/') && !req.secure){
    res.status(426).json({code:'HTTPS_REQUIRED',message:'Güvenli HTTPS bağlantısı gerekli.'});return;
  }
  if(env.isProduction && req.secure)res.setHeader('strict-transport-security','max-age=31536000');
  next();
}
