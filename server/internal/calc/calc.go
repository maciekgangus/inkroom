// Package calc runs the AI chat's calculations (R-154, ADR 0053) in the calc container: Python
// with SymPy behind a Unix socket on a shared volume.
package calc

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"
)

// Result is what the code printed, and the last line of its error ("" when it ran through).
type Result struct {
	Output string `json:"output"`
	Error  string `json:"error"`
}

// Client talks to the calc server.
type Client struct{ http *http.Client }

// New returns a client of the server listening on the socket at path.
func New(path string) *Client {
	var d net.Dialer
	return &Client{&http.Client{
		// The server stops a run after 5 s; this is only for a server that hangs.
		Timeout: 15 * time.Second,
		Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return d.DialContext(ctx, "unix", path)
		}},
	}}
}

// Run runs code and returns its result; an error means the server itself failed.
func (c *Client) Run(ctx context.Context, code string) (Result, error) {
	body, err := json.Marshal(map[string]string{"code": code})
	if err != nil {
		return Result{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://calc/run", bytes.NewReader(body))
	if err != nil {
		return Result{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return Result{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Result{}, fmt.Errorf("calc: status %d", resp.StatusCode)
	}
	var r Result
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&r); err != nil {
		return Result{}, fmt.Errorf("calc: %w", err)
	}
	return r, nil
}
