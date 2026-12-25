export function assertFrozenDemoPrivateDirectory(directory:string):void
export function captureFrozenDemoCommand(options:{args:string[];cwd:string;environment:NodeJS.ProcessEnv;directory:string;timeoutMs?:number}):Promise<{directory:string;diagnosticsSha256:string|null;diagnosticsBytes:number}>
export function readFrozenDemoPrivateJson(file:string):unknown
