package config

import "testing"

func TestLoad_S3PrivateBucket(t *testing.T) {
	t.Setenv("S3_ENDPOINT", "http://seaweedfs:8333")
	t.Setenv("S3_BUCKET", "nexusmart-media-public")
	t.Setenv("S3_PRIVATE_BUCKET", "")

	cfg := Load()
	if cfg.S3Private.Bucket != DefaultS3PrivateBucket {
		t.Fatalf("default S3Private.Bucket: want %q, got %q", DefaultS3PrivateBucket, cfg.S3Private.Bucket)
	}
	if cfg.S3Private.Endpoint != cfg.S3.Endpoint {
		t.Fatalf("S3Private.Endpoint should inherit S3.Endpoint: want %q, got %q", cfg.S3.Endpoint, cfg.S3Private.Endpoint)
	}
	if !cfg.S3Private.Enabled() {
		t.Fatalf("expected S3Private.Enabled() to be true when S3_ENDPOINT is set")
	}

	t.Setenv("S3_PRIVATE_BUCKET", "custom-private-bucket")
	cfgOverride := Load()
	if cfgOverride.S3Private.Bucket != "custom-private-bucket" {
		t.Fatalf("override S3Private.Bucket: want custom-private-bucket, got %q", cfgOverride.S3Private.Bucket)
	}
}
