export declare const BROWSER_PROFILES: readonly [{
    readonly id: "desktop-en";
    readonly locale: "en-CA";
    readonly viewport: {
        readonly width: 1440;
        readonly height: 1000;
    };
    readonly mobile: false;
}, {
    readonly id: "desktop-fr";
    readonly locale: "fr-CA";
    readonly viewport: {
        readonly width: 1440;
        readonly height: 1000;
    };
    readonly mobile: false;
}, {
    readonly id: "mobile-en";
    readonly locale: "en-CA";
    readonly viewport: {
        readonly width: 390;
        readonly height: 844;
    };
    readonly mobile: true;
}, {
    readonly id: "mobile-fr";
    readonly locale: "fr-CA";
    readonly viewport: {
        readonly width: 390;
        readonly height: 844;
    };
    readonly mobile: true;
}];
export declare const REQUIRED_BROWSER_CHECKS: readonly ["member-password-totp-ui", "member-intake-labels-and-create", "member-case-list-reopen", "staff-password-totp-ui", "staff-case-read", "staff-deadline-create-reschedule-complete-cancel", "member-deadline-read-only", "other-member-case-denial", "foreign-tenant-case-denial", "finance-read-and-write-denial", "logout-revocation"];
export declare const AUTHENTICATED_CASEWORK_PROFILE: {
    readonly warmupSeconds: 10;
    readonly warmupRequestsPerSecond: 5;
    readonly stages: readonly [{
        readonly concurrency: 1;
        readonly durationSeconds: 60;
        readonly requestsPerSecond: 5;
    }, {
        readonly concurrency: 5;
        readonly durationSeconds: 180;
        readonly requestsPerSecond: 20;
    }];
    readonly minimumScheduledThroughputRatio: 0.95;
    readonly p95Ms: 500;
    readonly p99Ms: 1500;
    readonly errorRate: 0;
    readonly maxRequests: 10000;
};

export const DECLARED_NOT_IMPLEMENTED_OBSERVATIONS: ReadonlySet<string>;
export const nextRawArtifactNames: string[];
export function proofObject(value:unknown,label:string):Record<string,unknown>;
export interface NextEngineeringExpectation {executionId:string;sourceSha:string;sourcePlanDigest:string;sourcePlanFileSha256:string;boundarySourceDigest:string}
export interface BrowserProofInput {setup:string;externalRequestsBlocked:number;unhandledBrowserErrors:number;serverErrors:number;cleanup:{browserClosed:boolean;contextsClosed:boolean;errors:string[]};profiles:Array<{id:string;locale:string;viewport:{width:number;height:number};status:string;checks:Array<{name:string;status:string}>}>}
export function browserProofPassed(result:BrowserProofInput):boolean;
export interface NextEngineeringProof {status:string;sourceSha:string;executionId:string;globalAcceptanceStatus:unknown;rawCliExitCode:unknown;scope:string;stagingAcceptance:string;productionDeployment:boolean}
export function verifyNextEngineeringComponents(raw:unknown,rawExit:unknown,expected:NextEngineeringExpectation):NextEngineeringProof;
export function verifyNextEngineeringArtifacts(directory:string,expected:NextEngineeringExpectation):NextEngineeringProof;
