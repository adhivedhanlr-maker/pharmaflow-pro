import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountingPermission, ACCOUNTING_PERMISSIONS, PermissionsService } from '../../permissions/permissions.service';

const ACCOUNTING_ACCESS_KEY = 'accountingAccess';

/**
 * Which Accounting page permissions may use this endpoint (any one is enough).
 * With an empty list, any Accounting permission is enough (shared look-ups such as the ledger list).
 * Set on the controller, and on a method to override it.
 */
export const AccountingAccess = (...permissions: AccountingPermission[]) => SetMetadata(ACCOUNTING_ACCESS_KEY, permissions);

/**
 * Accounting permissions come from Settings → Role Permissions (one switch per Accounting page).
 * Admin-only actions still use @Roles(Role.ADMIN) on top of this.
 */
@Injectable()
export class AccountingAccessGuard implements CanActivate {
    private readonly permissions: PermissionsService;

    constructor(private readonly reflector: Reflector, prisma: PrismaService) {
        this.permissions = new PermissionsService(prisma);
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const required = this.reflector.getAllAndOverride<AccountingPermission[] | undefined>(ACCOUNTING_ACCESS_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        const user = context.switchToHttp().getRequest()?.user;
        const allowed = await this.permissions.effectivePermissions(user?.tenantId, user?.userId, user?.role);
        const needed: readonly string[] = required?.length ? required : ACCOUNTING_PERMISSIONS;
        if (!needed.some((p) => allowed.includes(p))) {
            throw new ForbiddenException('You do not have permission for this part of Accounting. Ask your admin to turn it on in Settings → Role Permissions.');
        }
        return true;
    }
}
