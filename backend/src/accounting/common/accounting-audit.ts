import { AuditAction, AuditLogService } from '../../audit/audit-log.service';

/** Writes an accounting action to the audit log with the user, tenant, IP and browser of the request. */
export function logAccounting(audit: AuditLogService, req: any, action: AuditAction, entity: string, entityId: string, details: unknown) {
    return audit.log({
        userId: req.user.userId,
        tenantId: req.user.tenantId,
        action,
        entity,
        entityId,
        details,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
    });
}
