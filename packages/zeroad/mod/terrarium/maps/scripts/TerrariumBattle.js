// The Agent Terrarium battle: two armies, two generals and a temple in the middle.
// Everything here runs inside the simulation, from settings recorded in the replay,
// so a replay rebuilds the exact same battle. Configuration comes from
// InitAttributes.settings.TerrariumBattle (see packages/zeroad/src/scenario.ts).

Trigger.prototype.TerrariumInit = function()
{
	const cfg = InitAttributes.settings.TerrariumBattle;
	const cmpRange = Engine.QueryInterface(SYSTEM_ENTITY, IID_RangeManager);
	const size = TriggerHelper.GetMapSizeTerrain();
	const centre = new Vector2D(size / 2, size / 2);
	this.terrarium = { "generals": {}, "temple": undefined, "winner": undefined, "reason": undefined };

	// Clear the middle of the map for the temple and the fight around it.
	for (const ent of cmpRange.ExecuteQueryAroundPos(centre, 0, cfg.clearing, [0], IID_Position, false))
		Engine.DestroyEntity(ent);

	const temple = Engine.AddEntity(cfg.temple);
	Engine.QueryInterface(temple, IID_Position).JumpTo(centre.x, centre.y);
	Engine.QueryInterface(temple, IID_Position).SetYRotation(Math.PI / 4);
	Engine.QueryInterface(temple, IID_Ownership).SetOwner(0);
	this.terrarium.temple = temple;

	for (const side of cfg.sides)
	{
		const player = side.player;
		// Only the civic centre stays: no workers, no starting cavalry.
		let base;
		for (const ent of cmpRange.GetEntitiesByPlayer(player))
		{
			if (TriggerHelper.EntityMatchesClassList(ent, "CivCentre"))
				base = ent;
			else if (!TriggerHelper.EntityMatchesClassList(ent, "Structure"))
				Engine.DestroyEntity(ent);
		}
		const basePos = Engine.QueryInterface(base, IID_Position).GetPosition2D();
		// The army stands between its base and the temple, facing the temple.
		const forward = Vector2D.sub(centre, basePos).normalize();
		const right = new Vector2D(forward.y, -forward.x);
		const front = Vector2D.add(basePos, Vector2D.mult(forward, cfg.armyDistance));
		const angle = Math.atan2(forward.x, forward.y);

		// Clear trees where the army stands.
		for (const ent of cmpRange.ExecuteQueryAroundPos(front, 0, 45, [0], IID_Position, false))
			Engine.DestroyEntity(ent);

		let row = 0;
		for (const squad of side.army)
		{
			const perRow = squad.perRow || 10;
			for (let i = 0; i < squad.count; ++i)
			{
				const r = row + Math.floor(i / perRow);
				const c = (i % perRow) - (Math.min(squad.count, perRow) - 1) / 2;
				const pos = Vector2D.add(Vector2D.add(front, Vector2D.mult(right, c * 3.2)), Vector2D.mult(forward, -r * 3.6));
				const ent = Engine.AddEntity(squad.template);
				Engine.QueryInterface(ent, IID_Ownership).SetOwner(player);
				const cmpPos = Engine.QueryInterface(ent, IID_Position);
				cmpPos.JumpTo(pos.x, pos.y);
				cmpPos.SetYRotation(angle);
				if (squad.general)
					this.terrarium.generals[player] = ent;
			}
			row += Math.ceil(squad.count / perRow) + 0.6;
		}

		const cmpPlayer = QueryPlayerIDInterface(player);
		cmpPlayer.SetResourceCounts(side.resources);
		// Room to train reinforcements without building houses.
		cmpPlayer.AddPopulationBonuses(100);
	}

	this.RegisterTrigger("OnInterval", "TerrariumCheck", { "enabled": true, "delay": 1000, "interval": 1000 });
};

/** Losing your general loses the battle; otherwise the temple decides when time runs out. */
Trigger.prototype.TerrariumCheck = function()
{
	if (this.terrarium.winner !== undefined)
		return;
	const cfg = InitAttributes.settings.TerrariumBattle;
	const alive = player => {
		const ent = this.terrarium.generals[player];
		const cmpHealth = Engine.QueryInterface(ent, IID_Health);
		return !!cmpHealth && cmpHealth.GetHitpoints() > 0;
	};
	const players = cfg.sides.map(s => s.player);
	const fallen = players.filter(p => !alive(p));
	if (fallen.length == 1)
		return this.TerrariumEnd(players.find(p => p != fallen[0]), "general");
	if (fallen.length == 2)
		return this.TerrariumEnd(0, "generals");
	if (TriggerHelper.GetTime() >= cfg.timeLimit * 1000)
	{
		const owner = Engine.QueryInterface(this.terrarium.temple, IID_Ownership).GetOwner();
		return this.TerrariumEnd(owner, owner ? "temple" : "nobody");
	}
};

Trigger.prototype.TerrariumEnd = function(winner, reason)
{
	this.terrarium.winner = winner;
	this.terrarium.reason = reason;
	if (winner)
		TriggerHelper.SetPlayerWon(winner,
			n => markForPluralTranslation("%(lastPlayer)s has won the battle.", "%(players)s and %(lastPlayer)s have won the battle.", n),
			n => markForPluralTranslation("%(lastPlayer)s has lost the battle.", "%(players)s and %(lastPlayer)s have lost the battle.", n));
};

{
	const cmpTrigger = Engine.QueryInterface(SYSTEM_ENTITY, IID_Trigger);
	cmpTrigger.DoAfterDelay(0, "TerrariumInit", {});
}
