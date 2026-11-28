"""Read-only view of the primary role's active memories."""

from services.agent.memory.service import SECRET


def memory_graph(runtime):
    records = runtime.memory.list('primary')
    if not records:
        return {'records': [], 'recall': None}
    original = {
        row['id']: row['content'] for row in runtime.db.rows(
            """SELECT m.id, msg.content
               FROM memory_records m JOIN messages msg ON msg.id = m.source_ref
               WHERE m.person_id = 'primary' AND m.status = 'active' AND m.source = 'desktop'
                 AND msg.conversation_id = 'human:default' AND msg.role = 'user'"""
        )
        if not SECRET.search(row['content'])
    }
    visible = [
        {**{key: row[key] for key in ('id', 'type', 'content', 'source', 'created_at', 'updated_at')},
         'original': original.get(row['id'], '')}
        for row in records
    ]
    recall = runtime.memory_recall
    if recall:
        active_ids = {row['id'] for row in visible}
        recall = {**recall, 'ids': [record_id for record_id in recall['ids'] if record_id in active_ids]}
    return {'records': visible, 'recall': recall}
