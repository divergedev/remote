// SPDX-License-Identifier: Apache-2.0
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

const (
	defaultAddr    = ":8080"
	defaultDistDir = "/srv/ui/dist"
	defaultPrefix  = "/ui"
)

func envOrDefault(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok {
		return v
	}
	return fallback
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	addr := flag.String("addr", envOrDefault("REMOTE_WEB_ADDR", defaultAddr), "HTTP listen address")
	distDir := flag.String("dist-dir", envOrDefault("REMOTE_WEB_DIST_DIR", defaultDistDir), "path to built web dist directory")
	rawPrefix := flag.String("prefix", envOrDefault("REMOTE_WEB_PREFIX", defaultPrefix), "URL path prefix matching built index.html asset paths; empty or '/' for root")
	validateOnly := flag.Bool("validate-only", false, "validate configuration and dist bundle, then exit")
	flag.Parse()

	prefix, err := NormalizePrefix(*rawPrefix)
	if err != nil {
		logger.Error("invalid prefix configuration", "prefix", *rawPrefix, "error", err)
		os.Exit(1)
	}

	distFS := os.DirFS(*distDir)
	if *validateOnly {
		if err := validateDistFS(distFS, prefix); err != nil {
			logger.Error("dist validation failed", "dist_dir", *distDir, "prefix", prefix, "error", err)
			os.Exit(1)
		}
		logger.Info("configuration valid", "dist_dir", *distDir, "prefix", prefix)
		return
	}

	if err := validateDistFS(distFS, prefix); err != nil {
		logger.Warn("dist bundle not ready at startup; /readyz will report 503 until available", "dist_dir", *distDir, "prefix", prefix, "error", err)
	}

	srv := &http.Server{
		Addr:              *addr,
		Handler:           NewHandler(distFS, prefix),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		logger.Info("starting remote-web server", "addr", *addr, "dist_dir", *distDir, "prefix", prefix)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			logger.Error("server exited with error", "error", err)
			os.Exit(1)
		}
	case <-ctx.Done():
		logger.Info("shutdown signal received")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Error("graceful shutdown failed; forcing close", "error", err)
			if closeErr := srv.Close(); closeErr != nil {
				logger.Error("forced close failed", "error", closeErr)
			}
			os.Exit(1)
		}
		logger.Info("server stopped cleanly")
	}
}
