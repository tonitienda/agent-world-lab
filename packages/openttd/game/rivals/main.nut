// Two rival companies in one OpenTTD world. Each request names the company it acts for; the
// TypeScript session decides which company a player may use. Deliberately finite operations:
// never evaluate code supplied over the admin port.
class TerrariumRivals extends GSController {
    fixture = null;
    totals = null;
    cargos = null;

    function Save() { return {fixture = this.fixture, totals = this.totals}; }
    function Load(version, data) {
        if ("fixture" in data) this.fixture = data.fixture;
        if ("totals" in data) this.totals = data.totals;
    }

    function Reply(id, ok, data) {
        if (!GSAdmin.Send({id = id, ok = ok, data = data})) {
            GSAdmin.Send({id = id, ok = false, data = {error = "reply exceeds JSON limit"}});
        }
    }
    function Item(id, item) { if (!GSAdmin.Send({id = id, item = item})) GSAdmin.Send({id = id, item = {error = "item exceeds JSON limit"}}); }

    function Inside(x, y) { return typeof x == "integer" && typeof y == "integer" && x >= 1 && y >= 1 && x < GSMap.GetMapSizeX() - 1 && y < GSMap.GetMapSizeY() - 1; }
    function Tile(x, y) {
        if (!this.Inside(x, y)) throw "invalid coordinates " + x + "," + y;
        return GSMap.GetTileIndex(x, y);
    }
    function Pos(tile) { return {x = GSMap.GetTileX(tile), y = GSMap.GetTileY(tile)}; }
    function Check(result) {
        if (!result) throw GSError.GetLastErrorString();
        return true;
    }
    function Cargo(name) {
        if (!(name in this.cargos)) throw "unknown cargo " + name;
        return this.cargos[name];
    }
    function FindCargos() {
        this.cargos = {};
        local labels = {COAL = "coal", WOOD = "wood", GOOD = "goods", PASS = "passengers", IORE = "iron_ore", STEL = "steel",
            GRAI = "grain", LVST = "livestock"};
        foreach (c, _ in GSCargoList()) {
            local label = GSCargo.GetCargoLabel(c);
            if (label in labels) this.cargos[labels[label]] <- c;
        }
        foreach (name in ["coal", "wood", "goods", "passengers", "iron_ore", "steel", "grain", "livestock"]) if (!(name in this.cargos)) throw "temperate cargo missing: " + name;
    }

    // ---- World fixture (trusted, never a player tool) ----

    function PlaceIndustry(type_name, x, y) {
        local type = null;
        foreach (t, _ in GSIndustryTypeList()) if (GSIndustryType.GetName(t).tolower().find(type_name) != null) type = t;
        if (type == null) throw "industry type unavailable: " + type_name;
        local before = {};
        foreach (i, _ in GSIndustryList()) before[i] <- true;
        for (local r = 0; r <= 10; r++) {
            for (local dy = -r; dy <= r; dy++) for (local dx = -r; dx <= r; dx++) {
                if (max(abs(dx), abs(dy)) != r) continue;
                if (!this.Inside(x + dx, y + dy)) continue;
                if (GSIndustryType.BuildIndustry(type, GSMap.GetTileIndex(x + dx, y + dy))) {
                    foreach (i, _ in GSIndustryList()) {
                        if (i in before) continue;
                        GSIndustry.SetControlFlags(i, GSIndustry.INDCTL_NO_CLOSURE |
                            GSIndustry.INDCTL_NO_PRODUCTION_INCREASE | GSIndustry.INDCTL_NO_PRODUCTION_DECREASE);
                        return {id = i, name = GSIndustry.GetName(i), position = this.Pos(GSIndustry.GetLocation(i))};
                    }
                }
            }
        }
        throw "could not place " + type_name + ": " + GSError.GetLastErrorString() + " buildable=" + GSIndustryType.CanBuildIndustry(type);
    }

    function PlaceTown(name, x, y, size = GSTown.TOWN_SIZE_MEDIUM, city = false) {
        for (local r = 0; r <= 8; r += 2) {
            for (local dy = -r; dy <= r; dy += 2) for (local dx = -r; dx <= r; dx += 2) {
                if (!this.Inside(x + dx, y + dy)) continue;
                if (GSTown.FoundTown(GSMap.GetTileIndex(x + dx, y + dy), size, city, GSTown.ROAD_LAYOUT_2x2, name)) {
                    local best = null, d = 1000;
                    foreach (t, _ in GSTownList()) {
                        local p = this.Pos(GSTown.GetLocation(t));
                        local dist = abs(p.x - x - dx) + abs(p.y - y - dy);
                        if (dist < d) { d = dist; best = {id = t, name = GSTown.GetName(t), position = p}; }
                    }
                    return best;
                }
            }
        }
        throw "could not found town " + name;
    }

    function Setup(a) {
        if (this.fixture != null) throw "already set up";
        if (GSIndustry.GetIndustryCount() != 0) throw "setup requires an industry-free world";
        local size = GSMap.GetMapSizeX();
        local m = function(x) : (size) { return size - 1 - x; };
        local f = {};
        // The world generator always founds one town at random; give it a mirror twin so neither side gains.
        local generated = [];
        foreach (t, _ in GSTownList()) generated.append(t);
        f.towns <- [this.PlaceTown(a.town_names[0], a.town.x, a.town.y), this.PlaceTown(a.town_names[1], m(a.town.x), a.town.y)];
        local twins = [];
        if ("mirror_generated" in a && a.mirror_generated) foreach (t in generated) {
            local p = this.Pos(GSTown.GetLocation(t));
            if (abs(m(p.x) - p.x) > 4) twins.append(this.PlaceTown(null, m(p.x), p.y, GSTown.TOWN_SIZE_LARGE, true));
        }
        if ("city" in a) f.city <- this.PlaceTown(a.city.name, a.city.x, a.city.y, GSTown.TOWN_SIZE_LARGE, true);
        f.mine <- this.PlaceIndustry("coal mine", a.mine.x, a.mine.y);
        f.power <- this.PlaceIndustry("power station", a.power.x, a.power.y);
        f.sawmill <- this.PlaceIndustry("sawmill", a.sawmill.x, a.sawmill.y);
        f.forests <- [this.PlaceIndustry("forest", a.forest.x, a.forest.y), this.PlaceIndustry("forest", m(a.forest.x), a.forest.y)];
        // Further industries: {key, type, x, y, level, mirror}. A mirrored one is a pair [west, east].
        f.extra_keys <- [];
        if ("extras" in a) foreach (e in a.extras) {
            local west = this.PlaceIndustry(e.type, e.x, e.y);
            f[e.key] <- e.mirror ? [west, this.PlaceIndustry(e.type, m(e.x), e.y)] : west;
            foreach (i in (e.mirror ? f[e.key] : [west])) if (e.level > 0) GSIndustry.SetProductionLevel(i.id, e.level, false, null);
            f.extra_keys.append(e.key);
        }
        // Busier primaries make a one-year race worth contesting (16 is the game's default level).
        GSIndustry.SetProductionLevel(f.mine.id, a.levels.mine, false, null);
        foreach (fo in f.forests) GSIndustry.SetProductionLevel(fo.id, a.levels.forest, false, null);
        f.other_towns <- [];
        foreach (t, _ in GSTownList()) if (t != f.towns[0].id && t != f.towns[1].id)
            f.other_towns.append({id = t, name = GSTown.GetName(t), position = this.Pos(GSTown.GetLocation(t)), population = GSTown.GetPopulation(t)});
        local hq = [];
        for (local c = 0; c < 2; c++) {
            if (GSCompany.ResolveCompanyID(c) == GSCompany.COMPANY_INVALID) throw "company " + c + " unavailable";
            local mode = GSCompanyMode(c);
            this.Check(GSCompany.SetLoanAmount(a.loan));
            GSCompany.SetName(a.names[c]);
            GSCompany.SetPresidentName(a.presidents[c]);
            // House colours match the show's scoreboards: Claude orange, Codex green.
            GSCompany.SetPrimaryLiveryColour(GSCompany.LS_DEFAULT, c == 0 ? GSCompany.COLOUR_ORANGE : GSCompany.COLOUR_DARK_GREEN);
            local hx = c == 0 ? a.hq.x : m(a.hq.x) - 1;
            local placed = null;
            for (local dy = 0; dy <= 8 && placed == null; dy += 2) foreach (sy in [1, -1]) {
                if (placed != null) break;
                local t = GSMap.GetTileIndex(hx, a.hq.y + dy * sy);
                if (GSCompany.BuildCompanyHQ(t)) placed = this.Pos(t);
            }
            hq.append(placed);
            mode = null;
        }
        f.hq <- hq;
        this.fixture = f;
        this.totals = [];
        for (local c = 0; c < 2; c++) this.totals.append({coal = 0, wood = 0, goods = 0, passengers = 0, mine_coal = 0, mill_goods = 0,
            iron_ore = 0, steel = 0, farm = 0});
        this.Tally();
        return f;
    }

    // Market shocks during the match (trusted, sent by the session on schedule, never a player tool).
    function Shock(a) {
        local f = this.fixture;
        if (f == null) throw "world not set up";
        if (a.kind == "level") {
            if (!(a.key in f)) throw "no industry " + a.key;
            local first = true;
            foreach (ind in (typeof f[a.key] == "array" ? f[a.key] : [f[a.key]])) {
                GSIndustry.SetProductionLevel(ind.id, a.level, first, a.news);
                first = false;
            }
            return {key = a.key, level = a.level};
        }
        if (a.kind == "open") {
            if (a.key in f) throw "already open: " + a.key;
            local placed = this.PlaceIndustry(a.type, a.x, a.y);
            f[a.key] <- placed;
            if ("level" in a) GSIndustry.SetProductionLevel(placed.id, a.level, true, a.news);
            return placed;
        }
        throw "unknown shock";
    }

    // Cargo monitors report amounts since the previous read; keep running totals per company.
    function Tally() {
        local f = this.fixture;
        if (f == null) return;
        for (local c = 0; c < 2; c++) {
            local t = this.totals[c];
            t.coal += GSCargoMonitor.GetIndustryDeliveryAmount(c, this.cargos.coal, f.power.id, true);
            t.wood += GSCargoMonitor.GetIndustryDeliveryAmount(c, this.cargos.wood, f.sawmill.id, true);
            t.mine_coal += GSCargoMonitor.GetIndustryPickupAmount(c, this.cargos.coal, f.mine.id, true);
            if ("mine2" in f) t.mine_coal += GSCargoMonitor.GetIndustryPickupAmount(c, this.cargos.coal, f.mine2.id, true);
            t.mill_goods += GSCargoMonitor.GetIndustryPickupAmount(c, this.cargos.goods, f.sawmill.id, true);
            if ("steel_mill" in f) {
                t.iron_ore += GSCargoMonitor.GetIndustryDeliveryAmount(c, this.cargos.iron_ore, f.steel_mill.id, true);
            }
            if ("factory" in f) {
                t.steel += GSCargoMonitor.GetIndustryDeliveryAmount(c, this.cargos.steel, f.factory.id, true);
                t.farm += GSCargoMonitor.GetIndustryDeliveryAmount(c, this.cargos.grain, f.factory.id, true);
                t.farm += GSCargoMonitor.GetIndustryDeliveryAmount(c, this.cargos.livestock, f.factory.id, true);
            }
            foreach (town, _ in GSTownList()) {
                t.goods += GSCargoMonitor.GetTownDeliveryAmount(c, this.cargos.goods, town, true);
                t.passengers += GSCargoMonitor.GetTownDeliveryAmount(c, this.cargos.passengers, town, true);
            }
        }
    }

    // ---- Reading the world ----

    function VehicleState(v) {
        local s = GSVehicle.GetState(v);
        if (s == GSVehicle.VS_CRASHED) return "crashed";
        if (s == GSVehicle.VS_IN_DEPOT) return "stopped_in_depot";
        if (s == GSVehicle.VS_STOPPED) return "stopped";
        if (s == GSVehicle.VS_BROKEN) return "broken_down";
        if (s == GSVehicle.VS_AT_STATION) return "at_station";
        return "running";
    }

    function Loads(v) {
        local loads = {};
        foreach (name, c in this.cargos) {
            local cap = GSVehicle.GetCapacity(v, c);
            if (cap > 0) loads[name] <- {load = GSVehicle.GetCargoLoad(v, c), capacity = cap};
        }
        return loads;
    }

    function Vehicles(c, id) {
        local mode = GSCompanyMode(c);
        local value = 0, count = 0, crashed = 0, profit = 0;
        foreach (v, _ in GSVehicleList()) {
            local state = this.VehicleState(v);
            local p = GSVehicle.GetProfitThisYear(v) + GSVehicle.GetProfitLastYear(v);
            if (state == "crashed") crashed++; else { value += GSVehicle.GetCurrentValue(v); count++; profit += p; }
            if (id != null) this.Item(id, {vehicle = v, kind = GSVehicle.GetVehicleType(v) == GSVehicle.VT_RAIL ? "train" : "road",
                name = GSEngine.GetName(GSVehicle.GetEngineType(v)), position = this.Pos(GSVehicle.GetLocation(v)),
                state = state, speed = GSVehicle.GetCurrentSpeed(v), cargo = this.Loads(v), wagons = GSVehicle.GetNumWagons(v) - 1,
                profit = p, value = GSVehicle.GetCurrentValue(v), orders = GSOrder.GetOrderCount(v)});
        }
        return {value = value, count = count, crashed = crashed, profit = profit};
    }

    function Stations(c, id) {
        local mode = GSCompanyMode(c);
        local n = 0;
        foreach (s, _ in GSStationList(GSStation.STATION_ANY)) {
            n++;
            if (id == null) continue;
            local waiting = {}, rating = {};
            foreach (name, cargo in this.cargos) {
                local w = GSStation.GetCargoWaiting(s, cargo);
                if (w > 0) waiting[name] <- w;
                if (GSStation.HasCargoRating(s, cargo)) rating[name] <- GSStation.GetCargoRating(s, cargo);
            }
            local kinds = [];
            if (GSStation.HasStationType(s, GSStation.STATION_TRAIN)) kinds.append("rail");
            if (GSStation.HasStationType(s, GSStation.STATION_TRUCK_STOP)) kinds.append("truck");
            if (GSStation.HasStationType(s, GSStation.STATION_BUS_STOP)) kinds.append("bus");
            this.Item(id, {station = s, name = GSBaseStation.GetName(s), position = this.Pos(GSBaseStation.GetLocation(s)),
                kinds = kinds, waiting = waiting, rating = rating});
        }
        return n;
    }

    function Company(c) {
        local mode = GSCompanyMode(c);
        local income = 0, expenses = 0;
        for (local q = 0; q <= 4; q++) {
            income += GSCompany.GetQuarterlyIncome(GSCompany.COMPANY_SELF, q);
            expenses += GSCompany.GetQuarterlyExpenses(GSCompany.COMPANY_SELF, q);
        }
        local balance = GSCompany.GetBankBalance(GSCompany.COMPANY_SELF);
        local loan = GSCompany.GetLoanAmount();
        mode = null;
        local fleet = this.Vehicles(c, null);
        return {company = c, name = GSCompany.GetName(c), balance = balance, loan = loan, income = income, expenses = expenses,
            fleet_value = fleet.value, vehicles = fleet.count, crashed = fleet.crashed, fleet_profit = fleet.profit,
            net_worth = balance - loan + fleet.value, stations = this.Stations(c, null), delivered = this.totals[c]};
    }

    function IndustryItem(key, ind) {
        local item = {key = key, name = ind.name, position = ind.position, produced_last_month = {}, transported_pct = {}};
        foreach (name, cargo in this.cargos) {
            local p = GSIndustry.GetLastMonthProduction(ind.id, cargo);
            if (p > 0) { item.produced_last_month[name] <- p; item.transported_pct[name] <- GSIndustry.GetLastMonthTransportedPercentage(ind.id, cargo); }
        }
        return item;
    }

    function Industries() {
        local f = this.fixture, out = [];
        local keys = ["mine", "mine2", "power", "sawmill", "forests"];
        if ("extra_keys" in f) keys.extend(f.extra_keys);
        foreach (key in keys) {
            if (!(key in f)) continue;
            if (typeof f[key] == "array") foreach (n, ind in f[key]) out.append(this.IndustryItem(key + n, ind));
            else out.append(this.IndustryItem(key, f[key]));
        }
        foreach (n, t in f.towns) out.append({key = "town" + n, name = t.name, position = t.position, population = GSTown.GetPopulation(t.id),
            passengers_last_month = GSTown.GetLastMonthProduction(t.id, this.cargos.passengers)});
        return out;
    }

    function Glyph(c, t) {
        if (GSTile.IsWaterTile(t)) return "~";
        local owner = GSTile.GetOwner(t);
        local mine = owner == c, rival = owner == 1 - c;
        if (GSTile.IsStationTile(t)) return mine ? "S" : rival ? "Q" : "X";
        if (GSRoad.IsRoadDepotTile(t) || GSRail.IsRailDepotTile(t)) return mine ? "D" : "X";
        if (GSIndustry.IsValidIndustry(GSIndustry.GetIndustryID(t))) return "I";
        local rail = GSTile.HasTransportType(t, GSTile.TRANSPORT_RAIL);
        local road = GSTile.HasTransportType(t, GSTile.TRANSPORT_ROAD);
        if (rail && road) return "+";
        if (rail) return mine ? "=" : rival ? "x" : "X";
        if (road) return "R";
        if (GSTile.IsHouseTile(t)) return "H";
        if (GSTile.IsBuildable(t)) return GSTile.GetSlope(t) == GSTile.SLOPE_FLAT ? "." : "s";
        return "X";
    }

    function Map(c, a, id) {
        local r = a.radius;
        if (typeof r != "integer" || r < 1 || r > 16) throw "radius must be 1..16";
        local n = 0;
        for (local y = a.y - r; y <= a.y + r; y++) {
            local row = "";
            for (local x = a.x - r; x <= a.x + r; x++) row += this.Inside(x, y) ? this.Glyph(c, GSMap.GetTileIndex(x, y)) : " ";
            this.Item(id, {y = y, x = a.x - r, row = row});
            n++;
        }
        return n;
    }

    function Sites(c, a, id) {
        local cargo = this.Cargo(a.cargo);
        local radius = a.station == "rail" ? GSStation.GetCoverageRadius(GSStation.STATION_TRAIN)
            : GSStation.GetCoverageRadius(a.cargo == "passengers" ? GSStation.STATION_BUS_STOP : GSStation.STATION_TRUCK_STOP);
        local r = a.radius, n = 0;
        if (typeof r != "integer" || r < 1 || r > 10) throw "radius must be 1..10";
        for (local y = a.y - r; y <= a.y + r; y++) for (local x = a.x - r; x <= a.x + r; x++) {
            if (!this.Inside(x, y)) continue;
            local t = GSMap.GetTileIndex(x, y);
            if (!GSTile.IsBuildable(t) || GSTile.GetSlope(t) != GSTile.SLOPE_FLAT) continue;
            local accepts = GSTile.GetCargoAcceptance(t, cargo, 1, 1, radius);
            local produces = GSTile.GetCargoProduction(t, cargo, 1, 1, radius);
            if (accepts >= 8 || produces > 0) { this.Item(id, {x = x, y = y, accepts = accepts, produces = produces}); n++; }
            if (n >= 60) return n;
        }
        return n;
    }

    function Engines(a) {
        local cargo = this.Cargo(a.cargo), out = [];
        if (a.kind == "road") {
            foreach (e, _ in GSEngineList(GSVehicle.VT_ROAD)) {
                if (!GSEngine.IsBuildable(e) || GSEngine.GetCargoType(e) != cargo) continue;
                out.append({engine = e, name = GSEngine.GetName(e), price = GSEngine.GetPrice(e), capacity = GSEngine.GetCapacity(e),
                    speed_kmh = GSEngine.GetMaxSpeed(e), running_cost = GSEngine.GetRunningCost(e)});
            }
        } else {
            local rt = GSRail.GetCurrentRailType();
            foreach (e, _ in GSEngineList(GSVehicle.VT_RAIL)) {
                if (!GSEngine.IsBuildable(e) || !GSEngine.CanRunOnRail(e, rt)) continue;
                if (GSEngine.IsWagon(e)) {
                    if (GSEngine.GetCargoType(e) != cargo) continue;
                    out.append({engine = e, role = "wagon", name = GSEngine.GetName(e), price = GSEngine.GetPrice(e), capacity = GSEngine.GetCapacity(e)});
                } else if (GSEngine.HasPowerOnRail(e, rt) && GSEngine.GetCapacity(e) <= 0) {
                    out.append({engine = e, role = "locomotive", name = GSEngine.GetName(e), price = GSEngine.GetPrice(e),
                        speed_kmh = GSEngine.GetMaxSpeed(e), power_hp = GSEngine.GetPower(e), running_cost = GSEngine.GetRunningCost(e)});
                }
            }
        }
        if (out.len() > 6) out = out.slice(0, 6);
        return out;
    }

    // ---- Construction ----

    function Path(points) {
        if (typeof points != "array" || points.len() < 2 || points.len() > 16) throw "points must list 2..16 waypoints";
        local tiles = [];
        for (local i = 0; i < points.len(); i++) {
            local p = points[i];
            this.Tile(p.x, p.y);
            if (i == 0) { tiles.append([p.x, p.y]); continue; }
            local q = points[i - 1];
            if (p.x != q.x && p.y != q.y) throw "waypoints " + i + " and " + (i + 1) + " are not on one straight line (same x or same y)";
            if (p.x == q.x && p.y == q.y) throw "repeated waypoint " + (i + 1);
            local dx = p.x > q.x ? 1 : p.x < q.x ? -1 : 0, dy = p.y > q.y ? 1 : p.y < q.y ? -1 : 0;
            local x = q.x, y = q.y;
            while (x != p.x || y != p.y) { x += dx; y += dy; tiles.append([x, y]); }
        }
        return tiles;
    }

    function Costs(acc) { return acc.GetCosts(); }

    function BuildRail(c, points) {
        local tiles = this.Path(points);
        local acc = GSAccounting();
        local built = 0, skipped = 0;
        local idx = function(p) { return GSMap.GetTileIndex(p[0], p[1]); };
        for (local i = 0; i < tiles.len(); i++) {
            local t = idx(tiles[i]);
            if ((GSTile.IsStationTile(t) || GSRail.IsRailDepotTile(t)) && GSTile.GetOwner(t) == c) { skipped++; continue; }
            local prev = i > 0 ? tiles[i - 1] : [2 * tiles[i][0] - tiles[i + 1][0], 2 * tiles[i][1] - tiles[i + 1][1]];
            local next = i < tiles.len() - 1 ? tiles[i + 1] : [2 * tiles[i][0] - tiles[i - 1][0], 2 * tiles[i][1] - tiles[i - 1][1]];
            if (!GSRail.BuildRail(idx(prev), t, idx(next))) {
                if (GSError.GetLastError() == GSError.ERR_ALREADY_BUILT) { skipped++; continue; }
                return {ok = false, built_tiles = built, failed_at = {x = tiles[i][0], y = tiles[i][1]}, error = GSError.GetLastErrorString(), cost = acc.GetCosts()};
            }
            built++;
        }
        return {ok = true, built_tiles = built, already_there = skipped, cost = acc.GetCosts()};
    }

    function BuildRoad(c, points) {
        this.Path(points);
        local acc = GSAccounting();
        for (local i = 1; i < points.len(); i++) {
            local a = this.Tile(points[i - 1].x, points[i - 1].y), b = this.Tile(points[i].x, points[i].y);
            if (!GSRoad.BuildRoad(a, b) && GSError.GetLastError() != GSError.ERR_ALREADY_BUILT)
                return {ok = false, failed_segment = i, error = GSError.GetLastErrorString(), cost = acc.GetCosts()};
        }
        return {ok = true, cost = acc.GetCosts()};
    }

    function BuildTrain(a) {
        local depot = this.Tile(a.x, a.y);
        local acc = GSAccounting();
        local v = GSVehicle.BuildVehicle(depot, a.locomotive);
        if (!GSVehicle.IsValidVehicle(v)) throw GSError.GetLastErrorString();
        for (local i = 0; i < a.wagons; i++) {
            local w = GSVehicle.BuildVehicle(depot, a.wagon);
            if (!GSVehicle.IsValidVehicle(w)) { local e = GSError.GetLastErrorString(); GSVehicle.SellWagonChain(v, 0); throw e; }
            if (!GSVehicle.MoveWagon(w, 0, v, GSVehicle.GetNumWagons(v) - 1)) { local e = GSError.GetLastErrorString(); GSVehicle.SellWagonChain(w, 0); GSVehicle.SellWagonChain(v, 0); throw e; }
        }
        return {vehicle = v, wagons = GSVehicle.GetNumWagons(v) - 1, cargo = this.Loads(v), cost = acc.GetCosts()};
    }

    function Owned(v) { if (!GSVehicle.IsValidVehicle(v)) throw "not one of your vehicles: " + v; return v; }

    function Act(c, op, a, id) {
        switch (op) {
            case "company": {
                local s = this.Company(c);
                this.Vehicles(c, id);
                this.Stations(c, id);
                return s;
            }
            case "map": return this.Map(c, a, id);
        }
        // Keep "mode" alive: a "return this.F()" here would be a Squirrel tail call that drops it.
        local mode = GSCompanyMode(c);
        GSRoad.SetCurrentRoadType(GSRoad.ROADTYPE_ROAD);
        foreach (rt, _ in GSRailTypeList()) { GSRail.SetCurrentRailType(rt); break; }
        switch (op) {
            case "sites": { local r = this.Sites(c, a, id); return r; }
            case "engines": { local r = this.Engines(a); return r; }
            case "vehicle": {
                local v = this.Owned(a.vehicle), orders = [];
                for (local i = 0; i < GSOrder.GetOrderCount(v) && i < 8; i++)
                    orders.append({index = i, destination = this.Pos(GSOrder.GetOrderDestination(v, i)),
                        full_load = (GSOrder.GetOrderFlags(v, i) & GSOrder.OF_FULL_LOAD_ANY) != 0});
                return {vehicle = v, state = this.VehicleState(v), position = this.Pos(GSVehicle.GetLocation(v)), cargo = this.Loads(v), orders = orders};
            }
            case "build_road": { local r = this.BuildRoad(c, a.points); return r; }
            case "build_rail": { local r = this.BuildRail(c, a.points); return r; }
            case "build_road_stop": {
                local acc = GSAccounting();
                this.Check(GSRoad.BuildRoadStation(this.Tile(a.x, a.y), this.Tile(a.front_x, a.front_y),
                    a.kind == "bus" ? GSRoad.ROADVEHTYPE_BUS : GSRoad.ROADVEHTYPE_TRUCK, GSStation.STATION_NEW));
                // Join the entrance to the road in front; the bare station would leave it unreachable.
                GSRoad.BuildRoad(this.Tile(a.front_x, a.front_y), this.Tile(a.x, a.y));
                return {ok = true, cost = acc.GetCosts()};
            }
            case "build_road_depot": {
                local acc = GSAccounting();
                this.Check(GSRoad.BuildRoadDepot(this.Tile(a.x, a.y), this.Tile(a.front_x, a.front_y)));
                GSRoad.BuildRoad(this.Tile(a.front_x, a.front_y), this.Tile(a.x, a.y));
                return {ok = true, cost = acc.GetCosts()};
            }
            case "build_rail_station": {
                local acc = GSAccounting();
                this.Check(GSRail.BuildRailStation(this.Tile(a.x, a.y), a.axis == "x" ? GSRail.RAILTRACK_NE_SW : GSRail.RAILTRACK_NW_SE,
                    a.platforms, a.length, GSStation.STATION_NEW));
                return {ok = true, cost = acc.GetCosts()};
            }
            case "build_rail_depot": {
                local acc = GSAccounting();
                this.Check(GSRail.BuildRailDepot(this.Tile(a.x, a.y), this.Tile(a.front_x, a.front_y)));
                return {ok = true, cost = acc.GetCosts()};
            }
            case "build_road_vehicle": {
                local acc = GSAccounting();
                local v = GSVehicle.BuildVehicle(this.Tile(a.x, a.y), a.engine);
                if (!GSVehicle.IsValidVehicle(v)) throw GSError.GetLastErrorString();
                return {vehicle = v, cargo = this.Loads(v), cost = acc.GetCosts()};
            }
            case "build_train": { local r = this.BuildTrain(a); return r; }
            case "append_order": {
                local flags = ("full_load" in a && a.full_load) ? GSOrder.OF_FULL_LOAD_ANY : GSOrder.OF_NONE;
                this.Check(GSOrder.AppendOrder(this.Owned(a.vehicle), this.Tile(a.x, a.y), flags));
                return {ok = true};
            }
            case "remove_order": this.Check(GSOrder.RemoveOrder(this.Owned(a.vehicle), a.index)); return {ok = true};
            case "start_stop": this.Check(GSVehicle.StartStopVehicle(this.Owned(a.vehicle))); return {ok = true, state = this.VehicleState(a.vehicle)};
            case "send_depot": this.Check(GSVehicle.SendVehicleToDepot(this.Owned(a.vehicle))); return {ok = true};
            case "sell_vehicle": {
                local v = this.Owned(a.vehicle);
                local acc = GSAccounting();
                this.Check(GSVehicle.GetVehicleType(v) == GSVehicle.VT_RAIL ? GSVehicle.SellWagonChain(v, 0) : GSVehicle.SellVehicle(v));
                return {ok = true, cost = acc.GetCosts()};
            }
            case "demolish": {
                local acc = GSAccounting();
                this.Check(GSTile.DemolishTile(this.Tile(a.x, a.y)));
                return {ok = true, cost = acc.GetCosts()};
            }
            case "set_loan": this.Check(GSCompany.SetLoanAmount(a.amount)); return {ok = true, loan = GSCompany.GetLoanAmount()};
        }
        throw "unsupported operation";
    }

    function Start() {
        this.SetCommandDelay(1);
        this.FindCargos();
        GSGame.Pause();
        while (true) {
            while (GSEventController.IsEventWaiting()) {
                local event = GSEventController.GetNextEvent();
                if (event.GetEventType() != GSEvent.ET_ADMIN_PORT) continue;
                local request = GSEventAdminPort.Convert(event).GetObject();
                local id = (typeof request == "table" && "id" in request) ? request.id : -1;
                try {
                    if (typeof request != "table" || !("op" in request) || !("args" in request)) throw "invalid request";
                    local op = request.op, a = request.args;
                    if (op == "setup") this.Reply(id, true, this.Setup(a));
                    else if (op == "shock") this.Reply(id, true, this.Shock(a));
                    else if (op == "geometry") this.Reply(id, true, {north_height = GSTile.GetMinHeight(GSMap.GetTileIndex(1, 1)),
                        south_height = GSTile.GetMinHeight(GSMap.GetTileIndex(GSMap.GetMapSizeX() - 2, GSMap.GetMapSizeY() - 2)),
                        size_x = GSMap.GetMapSizeX(), size_y = GSMap.GetMapSizeY()});
                    else if (op == "overview") {
                        if (this.fixture == null) throw "world not set up";
                        this.Tally();
                        this.Reply(id, true, {date = GSDate.GetCurrentDate(), paused = GSGame.IsPaused(),
                            companies = [this.Company(0), this.Company(1)], industries = this.Industries()});
                    } else if (op == "advance") {
                        local days = a.days;
                        if (typeof days != "integer" || days < 1 || days > 31) throw "days must be 1..31";
                        local start = GSDate.GetCurrentDate();
                        this.Check(GSGame.Unpause());
                        while (GSDate.GetCurrentDate() < start + days) this.Sleep(1);
                        this.Check(GSGame.Pause());
                        this.Tally();
                        this.Reply(id, true, {start_date = start, end_date = GSDate.GetCurrentDate(), paused = GSGame.IsPaused()});
                    } else {
                        if (!("company" in a) || (a.company != 0 && a.company != 1)) throw "company must be 0 or 1";
                        if (GSCompany.ResolveCompanyID(a.company) == GSCompany.COMPANY_INVALID) throw "company unavailable";
                        if (op != "map" && this.fixture == null) throw "world not set up";
                        this.Tally();
                        local result = this.Act(a.company, op, a, id);
                        this.Reply(id, true, result);
                    }
                } catch (error) {
                    this.Reply(id, false, {error = error == null ? "unknown game error" : error.tostring()});
                }
            }
            this.Sleep(1);
        }
    }
}
