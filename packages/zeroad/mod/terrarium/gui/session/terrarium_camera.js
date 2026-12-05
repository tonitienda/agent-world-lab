// Scripted camera for rendering a Terrarium battle from its replay.
// Reads terrarium/camera.json (written by scripts/zeroad-render.ts) and, only in
// a visual replay, hides the interface, slows the simulation so a software
// renderer keeps up, and moves the camera along the keyframes by game time.
// camera.json: {"simRate": 0.25, "end": ms, "statusBars": bool, "focusFactor": 1,
//   "keys": [{"t": ms, "x": .., "z": .., "rotY": rad, "zoom": .., "rotX": rad}, ...]} (x, z: the point to look at)

var g_Terrarium = {
	"config": Engine.FileExists("terrarium/camera.json") ? Engine.ReadJSONFile("terrarium/camera.json") : undefined,
	"started": false,
	"lastLog": 0,
	"frames": 0,
	"lastTime": -1,
	"lastAdvance": Date.now(),
	"turnWall": 0
};

g_Terrarium.lerp = function(a, b, f) { return a + (b - a) * f; };

g_Terrarium.ease = function(f) { return f * f * (3 - 2 * f); };

g_Terrarium.at = function(time)
{
	const keys = this.config.keys;
	if (time <= keys[0].t)
		return keys[0];
	for (let i = 1; i < keys.length; ++i)
	{
		if (time > keys[i].t)
			continue;
		const a = keys[i - 1], b = keys[i];
		const f = b.hold ? 0 : (this.config.linear ? (time - a.t) / Math.max(1, b.t - a.t) : this.ease((time - a.t) / Math.max(1, b.t - a.t)));
		const out = {};
		for (const k of ["x", "z", "rotY", "zoom", "rotX"])
			out[k] = this.lerp(a[k], b[k], f);
		return out;
	}
	return keys[keys.length - 1];
};

g_Terrarium.tick = function()
{
	if (!this.config || !g_IsReplay)
		return;
	const state = GetSimState();
	if (!state)
		return;
	if (!this.started)
	{
		this.started = true;
		g_ShowGUI = false;
		updateCinemaPath();
		g_ShowAllStatusBars = !!this.config.statusBars;
		recalculateStatusBarDisplay();
		Engine.SetSimRate(this.config.simRate || 1);
		print("TERRARIUM start\n");
	}
	const time = state.timeElapsed;
	const now = Date.now();
	if (time != this.lastTime && this.lastTime >= 0)
		this.turnWall = now - this.lastAdvance;
	// Game time only moves in whole turns; between turns the renderer interpolates the units,
	// so the camera moves on too, by the wall time the last turn took (logged for the retiming).
	const turn = 200;
	const camTime = time == this.lastTime && this.turnWall > 0 ? time + turn * Math.min(1, (now - this.lastAdvance) / this.turnWall) : time;
	const cam = this.at(camTime);
	// Keys give the point to look at; the camera stands back from it along its heading.
	const back = cam.zoom * Math.cos(cam.rotX) * (this.config.focusFactor || 1);
	Engine.SetCameraData(cam.x - Math.sin(cam.rotY) * back, 0, cam.z - Math.cos(cam.rotY) * back, cam.rotX, cam.rotY, cam.zoom);
	++this.frames;
	print("TERRARIUM cam " + now + " " + Math.round(camTime) + "\n");
	if (now - this.lastLog > 5000)
	{
		print("TERRARIUM t=" + time + " fps=" + Engine.GetFPS() + " frames=" + this.frames + "\n");
		this.lastLog = now;
	}
	// The replay may stop short of camera.end: quit once game time stands still for five seconds.
	// Every change of game time is logged with the wall clock, so the screen capture can be
	// retimed to game time exactly (the game slows down unevenly under software rendering).
	if (time != this.lastTime)
	{
		this.lastTime = time;
		this.lastAdvance = now;
		print("TERRARIUM sync " + now + " " + time + "\n");
	}
	if (this.config.end && time >= this.config.end || now - this.lastAdvance > 5000)
	{
		print("TERRARIUM end t=" + time + "\n");
		Engine.Exit();
	}
};

{
	const original = onTick;
	onTick = function()
	{
		original();
		g_Terrarium.tick();
	};
}
