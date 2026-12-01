// Role -> permission map; also seeded into role_permissions so it is auditable in SQL.
export const PERMISSIONS: Record<string, string[]> = {
  traveler: ['search', 'booking:create', 'booking:read:own', 'booking:cancel:own', 'itinerary:own', 'notifications:own'],
  property_manager: ['search', 'property:manage:assigned', 'inventory:manage:assigned', 'rates:manage:assigned', 'booking:read:property', 'analytics:property', 'booking:cancel:property'],
  support_agent: ['search', 'booking:read:any', 'booking:lookup', 'support:manage', 'payment:read', 'booking:cancel:any'],
  admin: ['search', 'admin:all', 'booking:read:any', 'booking:lookup', 'payment:read', 'booking:cancel:any', 'users:manage', 'audit:read', 'analytics:platform', 'property:manage:any'],
};
export const can = (role: string, perm: string) => PERMISSIONS[role]?.includes(perm) ?? false;
