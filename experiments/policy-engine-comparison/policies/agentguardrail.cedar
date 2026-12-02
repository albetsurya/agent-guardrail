permit(
    principal == Agent::"calendar-assistant",
    action == Action::"calendar.event.create",
    resource == Calendar::"team-calendar"
)
when {
    context.tenant == "org-demo" &&
    (
        !(context has delegatedSubjectId) ||
        context.delegatedSubjectId == "alice"
    )
};

permit(
    principal == Agent::"revoked-agent",
    action == Action::"calendar.event.create",
    resource == Calendar::"team-calendar"
);

forbid(
    principal == Agent::"revoked-agent",
    action,
    resource
);
