class RivalsInfo extends GSInfo {
    function GetAuthor() { return "The Agent Terrarium"; }
    function GetName() { return "Terrarium Rivals"; }
    function GetDescription() { return "Restricted JSON bridge for two rival agent companies in one world."; }
    function GetVersion() { return 1; }
    function GetDate() { return "2026-12-17"; }
    function CreateInstance() { return "TerrariumRivals"; }
    function GetShortName() { return "ATRV"; }
    function GetAPIVersion() { return "15"; }
}
RegisterGS(RivalsInfo());
