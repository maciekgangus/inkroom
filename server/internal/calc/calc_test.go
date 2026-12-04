package calc

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"path/filepath"
	"testing"
)

func serve(t *testing.T, h http.HandlerFunc) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "calc.sock")
	l, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: h}
	go srv.Serve(l)
	t.Cleanup(func() { srv.Close() })
	return path
}

func TestRunsCodeOverTheSocket(t *testing.T) {
	path := serve(t, func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Code string }
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.URL.Path != "/run" || body.Code != "print(1+1)" {
			t.Errorf("%s %q", r.URL.Path, body.Code)
		}
		w.Write([]byte(`{"output": "2\n", "error": ""}`))
	})
	got, err := New(path).Run(context.Background(), "print(1+1)")
	if err != nil || got != (Result{Output: "2\n"}) {
		t.Fatalf("%+v %v", got, err)
	}
}

func TestBrokenServerIsAnError(t *testing.T) {
	path := serve(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusBadRequest) })
	if _, err := New(path).Run(context.Background(), "x"); err == nil {
		t.Fatal("want an error")
	}
	if _, err := New(filepath.Join(t.TempDir(), "none.sock")).Run(context.Background(), "x"); err == nil {
		t.Fatal("want an error without a server")
	}
}
