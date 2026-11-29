import { Injectable, NotFoundException, ConflictException, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { SalesGateway } from '../sales/sales.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { ACCOUNTING_CONFIGURED, ACCOUNTING_PERMISSIONS, ALL_PERMISSIONS } from '../permissions/permissions.service';
import { Prisma, Role } from '@prisma/client';
import { ListQueryInput, pageMeta, parseListQuery } from '../accounting/common/list-query';

const USER_SORTS = ['name', 'username', 'role', 'createdAt'] as const;

const KNOWN_PERMISSIONS: readonly string[] = [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSIONS, ACCOUNTING_CONFIGURED];

/** Keeps only real permission names (per-user list from the Users page) */
function cleanPermissions(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) throw new BadRequestException('permissions must be a list');
    return [...new Set(value.filter((p): p is string => typeof p === 'string' && KNOWN_PERMISSIONS.includes(p)))];
}

function cleanRole(value: unknown): Role | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !(Object.values(Role) as string[]).includes(value)) throw new BadRequestException('Unknown role');
    return value as Role;
}

@Injectable()
export class UsersService {
    constructor(
        private prisma: PrismaService,
        private salesGateway: SalesGateway,
        private notifications: NotificationsService
    ) { }

    /**
     * User Management table: one page of users with search (name / username) and sorting.
     * ?page=&pageSize=10|25|50|100&sortBy=name|username|role|createdAt&sortDir=asc|desc&search=
     */
    async listPaged(tenantId: string | undefined, q: ListQueryInput) {
        const lq = parseListQuery(q, USER_SORTS, 'createdAt', 'desc');
        const where: Prisma.UserWhereInput = {
            ...(tenantId ? { tenantId } : {}),
            ...(lq.search ? {
                OR: [
                    { name: { contains: lq.search, mode: 'insensitive' } },
                    { username: { contains: lq.search, mode: 'insensitive' } },
                ],
            } : {}),
        };
        const orderBy: Prisma.UserOrderByWithRelationInput[] = lq.sortBy === 'createdAt'
            ? [{ createdAt: lq.sortDir }]
            : [{ [lq.sortBy]: lq.sortDir }, { createdAt: 'desc' }];
        const [items, total] = await Promise.all([
            this.prisma.user.findMany({
                where, orderBy, skip: lq.skip, take: lq.take,
                select: { id: true, username: true, name: true, role: true, canGenerateInvoice: true, permissions: true, createdAt: true },
            }),
            this.prisma.user.count({ where }),
        ]);
        return { items, ...pageMeta(lq, total) };
    }

    async findAll(tenantId?: string, role?: string) {
        const users = await this.prisma.user.findMany({
            where: {
                ...(tenantId ? { tenantId } : {}),
                ...(role ? { role: cleanRole(role) } : {}),
            },
            select: {
                id: true,
                username: true,
                name: true,
                role: true,
                tenantId: true,
                canGenerateInvoice: true,
                permissions: true,
                isOnDuty: true,
                createdAt: true,
                paymentMethod: true,
                monthlySalary: true,
                lastLat: true,
                lastLng: true,
            },
            orderBy: { createdAt: 'desc' }
        });
        return users;
    }

    async findOne(id: string, tenantId?: string) {
        const user = await this.prisma.user.findFirst({
            where: {
                id,
                ...(tenantId ? { tenantId } : {}),
            },
            select: {
                id: true,
                username: true,
                name: true,
                role: true,
                tenantId: true,
                canGenerateInvoice: true,
                permissions: true,
                isOnDuty: true,
                hourlyRate: true,
                overtimeRate: true,
                paymentMethod: true,
                monthlySalary: true,
                createdAt: true,
                lastLat: true,
                lastLng: true,
            },
        });
        if (!user) throw new NotFoundException('User not found');
        return user;
    }

    async create(data: any, tenantId?: string) {
        if (typeof data?.password !== 'string' || !data.password) throw new BadRequestException('Password is required');
        if (typeof data?.username !== 'string' || !data.username.trim()) throw new BadRequestException('Username is required');
        if (typeof data?.name !== 'string' || !data.name.trim()) throw new BadRequestException('Name is required');
        const hashedPassword = await bcrypt.hash(data.password, 10);
        try {
            return await this.prisma.user.create({
                data: {
                    // Only the fields the Users page sets — never raw request data
                    username: data.username.trim(),
                    name: data.name.trim(),
                    role: cleanRole(data.role),
                    canGenerateInvoice: data.canGenerateInvoice === true,
                    permissions: cleanPermissions(data.permissions) ?? [],
                    password: hashedPassword,
                    tenantId,
                },
                select: {
                    id: true,
                    username: true,
                    name: true,
                    role: true,
                    tenantId: true,
                    canGenerateInvoice: true,
                    permissions: true,
                },
            });
        } catch (error) {
            if (error.code === 'P2002') {
                throw new ConflictException('Username already exists');
            }
            throw error;
        }
    }

    async changePassword(userId: string, tenantId: string | undefined, currentPassword: string, newPassword: string) {
        if (!newPassword || newPassword.length < 8) {
            throw new BadRequestException('New password must be at least 8 characters');
        }
        if (!/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
            throw new BadRequestException('New password must contain at least one uppercase letter and one number');
        }
        const user = await this.prisma.user.findFirst({
            where: { id: userId, ...(tenantId ? { tenantId } : {}) },
            select: { id: true, password: true },
        });
        if (!user) throw new NotFoundException('User not found');
        const valid = await bcrypt.compare(currentPassword, user.password);
        if (!valid) throw new UnauthorizedException('Current password is incorrect');
        const hashed = await bcrypt.hash(newPassword, 10);
        await this.prisma.user.update({ where: { id: userId }, data: { password: hashed } });
        return { message: 'Password updated successfully' };
    }

    async update(id: string, body: any, tenantId?: string) {
        const userWhere = {
            id,
            ...(tenantId ? { tenantId } : {}),
        };
        // The user must belong to the same client company
        const existing = await this.prisma.user.findFirst({ where: userWhere, select: { id: true } });
        if (!existing) throw new NotFoundException('User not found');

        // Only fields the Users, Payroll and duty screens set — never raw request data
        const data: Record<string, unknown> = {};
        if (typeof body?.username === 'string' && body.username.trim()) data.username = body.username.trim();
        if (typeof body?.name === 'string' && body.name.trim()) data.name = body.name.trim();
        if (body?.role !== undefined) data.role = cleanRole(body.role);
        if (typeof body?.canGenerateInvoice === 'boolean') data.canGenerateInvoice = body.canGenerateInvoice;
        if (body?.permissions !== undefined) data.permissions = cleanPermissions(body.permissions);
        if (typeof body?.isOnDuty === 'boolean') data.isOnDuty = body.isOnDuty;
        if (body?.paymentMethod === 'HOURLY' || body?.paymentMethod === 'SALARY') data.paymentMethod = body.paymentMethod;
        for (const key of ['hourlyRate', 'overtimeRate', 'monthlySalary'] as const) {
            if (body?.[key] !== undefined) {
                const n = Number(body[key]);
                if (!Number.isFinite(n) || n < 0) throw new BadRequestException(`${key} must be a positive number`);
                data[key] = n;
            }
        }
        if (typeof body?.password === 'string' && body.password) {
            data.password = await bcrypt.hash(body.password, 10);
        }
        if (data.isOnDuty !== undefined) {
            if (data.isOnDuty === true) {
                // Determine start of day for check
                const startOfDay = new Date();
                startOfDay.setHours(0, 0, 0, 0);

                // Create new attendance record
                await this.prisma.attendance.create({
                    data: {
                        userId: id,
                        tenantId,
                        startTime: new Date(),
                    }
                });

                // Email Notification
                const user = await this.prisma.user.findFirst({ where: userWhere });
                if (user) {
                    this.notifications.notifyAdminOfDutyStart(user.name, new Date());
                }
            } else {
                // User going off duty - Close the last open session
                const lastSession = await this.prisma.attendance.findFirst({
                    where: {
                        userId: id,
                        ...(tenantId ? { tenantId } : {}),
                        endTime: null
                    },
                    orderBy: { startTime: 'desc' }
                });

                if (lastSession) {
                    const endTime = new Date();
                    const duration = (endTime.getTime() - new Date(lastSession.startTime).getTime()) / (1000 * 60); // minutes

                    await this.prisma.attendance.update({
                        where: { id: lastSession.id },
                        data: {
                            endTime,
                            duration
                        }
                    });
                }
            }
            // Notify admin of update
            this.salesGateway.notifyAttendanceUpdate({ userId: id, isOnDuty: data.isOnDuty });
        }

        return this.prisma.user.update({
            where: { id },
            data,
            select: {
                id: true,
                username: true,
                name: true,
                role: true,
                tenantId: true,
                canGenerateInvoice: true,
                permissions: true,
                isOnDuty: true,
                hourlyRate: true,
                overtimeRate: true,
                paymentMethod: true,
                monthlySalary: true,
            },
        });
    }

    async getAttendance(tenantId?: string) {
        return this.prisma.attendance.findMany({
            where: tenantId ? { tenantId } : undefined,
            orderBy: { startTime: 'desc' },
            include: {
                user: {
                    select: {
                        name: true,
                        role: true,
                        hourlyRate: true,
                        overtimeRate: true,
                        paymentMethod: true,
                        monthlySalary: true,
                    }
                }
            }
        });
    }

    async getUserAttendance(userId: string, tenantId?: string) {
        return this.prisma.attendance.findMany({
            where: { userId, ...(tenantId ? { tenantId } : {}) },
            orderBy: { startTime: 'desc' },
            include: {
                user: {
                    select: {
                        name: true,
                        role: true,
                        hourlyRate: true,
                        overtimeRate: true,
                        paymentMethod: true,
                        monthlySalary: true,
                    }
                }
            }
        });
    }

    async remove(id: string, tenantId?: string) {
        const user = await this.prisma.user.findFirst({
            where: {
                id,
                ...(tenantId ? { tenantId } : {}),
            },
        });

        if (!user) {
            throw new NotFoundException('User not found');
        }

        return this.prisma.user.delete({
            where: { id: user.id },
        });
    }
}
