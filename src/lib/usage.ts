export async function getUserUsage(userId: string) {
    return { plan_type: "pro", cycle_start: new Date(new Date().setMonth(new Date().getMonth() - 1)).toISOString() };
}
