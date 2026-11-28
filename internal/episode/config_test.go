package episode

import (
	"testing"

	"github.com/tonitienda/agent-world-lab/internal/config"
)

func mustConfig(t *testing.T, d string) config.Config {
	t.Helper()
	c, e := config.Load(d)
	if e != nil {
		t.Fatal(e)
	}
	return c
}

func TestStrictJSONAcceptsOneWholeOutputFence(t *testing.T) {
	var v struct{ Decision string }
	for _, in := range []string{
		`{"decision":"approve"}`,
		"```json\n{\"decision\":\"approve\"}\n```\n",
		"  ```\n{\"decision\":\"approve\"}\n```",
	} {
		v.Decision = ""
		if e := strictJSON([]byte(in), &v); e != nil || v.Decision != "approve" {
			t.Fatalf("%q: %v %+v", in, e, v)
		}
	}
	for _, in := range []string{
		"Here you go:\n```json\n{\"decision\":\"approve\"}\n```",
		"```json\n{\"decision\":\"approve\"}\n```\n```json\n{}\n```",
	} {
		if strictJSON([]byte(in), &v) == nil {
			t.Fatalf("accepted %q", in)
		}
	}
}
