/**
 * What a family has put its name to: the snack and the halftime fruit.
 */

/**
 * Opens again whatever someone leaving the team had still to bring. Left alone,
 * the game goes on reading as covered by a family that is not coming.
 *
 * Games already played keep the name: it is the record of who did.
 */
export async function releaseDuties(db, teamId, userId) {
    const { rowCount } = await db.query(
        `UPDATE fixtures f
         SET snack_parent = CASE WHEN f.snack_user_id = $2 THEN '' ELSE f.snack_parent END,
             snack_user_id = NULLIF(f.snack_user_id, $2),
             fruit_parent = CASE WHEN f.fruit_user_id = $2 THEN '' ELSE f.fruit_parent END,
             fruit_user_id = NULLIF(f.fruit_user_id, $2)
         FROM teams t
         WHERE t.id = $1 AND f.team_id = t.id AND $2 IN (f.snack_user_id, f.fruit_user_id)
           AND f.status <> 'completed'
           AND f.game_date >= (NOW() AT TIME ZONE COALESCE(t.timezone, 'UTC'))::date`,
        [teamId, userId]
    );
    return rowCount;
}
