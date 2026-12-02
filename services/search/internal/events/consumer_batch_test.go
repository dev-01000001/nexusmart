package events

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nexusmart/core/services/search/internal/indexer"
)

type fakeDeliveryMsg struct {
	subject      string
	data         []byte
	headers      map[string]string
	numDelivered uint64

	mu         sync.Mutex
	acked      int
	nakDelays  []time.Duration
	inProgress int
	doneCh     chan struct{}
	doneOnce   sync.Once
}

func newFakeDeliveryMsg(subject string, data []byte, numDelivered uint64) *fakeDeliveryMsg {
	return &fakeDeliveryMsg{
		subject:      subject,
		data:         data,
		numDelivered: numDelivered,
		doneCh:       make(chan struct{}),
	}
}

func (m *fakeDeliveryMsg) Subject() string            { return m.subject }
func (m *fakeDeliveryMsg) Data() []byte               { return m.data }
func (m *fakeDeliveryMsg) Headers() map[string]string { return m.headers }
func (m *fakeDeliveryMsg) NumDelivered() uint64       { return m.numDelivered }

func (m *fakeDeliveryMsg) AckSync() error {
	m.mu.Lock()
	m.acked++
	m.mu.Unlock()
	m.doneOnce.Do(func() { close(m.doneCh) })
	return nil
}

func (m *fakeDeliveryMsg) NakWithDelay(delay time.Duration) error {
	m.mu.Lock()
	m.nakDelays = append(m.nakDelays, delay)
	m.mu.Unlock()
	m.doneOnce.Do(func() { close(m.doneCh) })
	return nil
}

func (m *fakeDeliveryMsg) InProgress() error {
	m.mu.Lock()
	m.inProgress++
	m.mu.Unlock()
	return nil
}

func (m *fakeDeliveryMsg) isAcked() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.acked > 0
}

func (m *fakeDeliveryMsg) nakCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.nakDelays)
}

func makeProductUpsertMsg(t *testing.T, eventID, productID, name string, numDelivered uint64) *fakeDeliveryMsg {
	t.Helper()
	payload, err := json.Marshal(ProductUpsertedPayload{
		ProductID:   productID,
		ShopID:      "shop-1",
		CategoryID:  "cat-1",
		Name:        name,
		Slug:        productID,
		MinPriceVND: 100000,
		MaxPriceVND: 100000,
		Status:      "APPROVED",
		TotalStock:  10,
		UpdatedAt:   time.Now().UTC().Format(time.RFC3339Nano),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	raw, err := json.Marshal(Envelope{
		EventID:    eventID,
		EventType:  SubjectProductUpserted,
		OccurredAt: time.Now().UTC(),
		Payload:    payload,
	})
	if err != nil {
		t.Fatalf("marshal envelope: %v", err)
	}
	return newFakeDeliveryMsg(SubjectProductUpserted, raw, numDelivered)
}

func makeProductDeleteMsg(t *testing.T, eventID, productID string, numDelivered uint64) *fakeDeliveryMsg {
	t.Helper()
	payload, err := json.Marshal(ProductDeletedPayload{
		ProductID: productID,
		ShopID:    "shop-1",
		UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	raw, err := json.Marshal(Envelope{
		EventID:    eventID,
		EventType:  SubjectProductDeleted,
		OccurredAt: time.Now().UTC(),
		Payload:    payload,
	})
	if err != nil {
		t.Fatalf("marshal envelope: %v", err)
	}
	return newFakeDeliveryMsg(SubjectProductDeleted, raw, numDelivered)
}

func makeCategoryUpdatedMsg(t *testing.T, eventID, catID string) *fakeDeliveryMsg {
	t.Helper()
	payload, err := json.Marshal(ProductCategoryUpdatedPayload{
		CategoryID: catID,
		Name:       "Cat " + catID,
		Slug:       catID,
		Action:     "UPSERT",
		UpdatedAt:  time.Now().UTC().Format(time.RFC3339Nano),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	raw, err := json.Marshal(Envelope{
		EventID:    eventID,
		EventType:  SubjectProductCategoryUpdated,
		OccurredAt: time.Now().UTC(),
		Payload:    payload,
	})
	if err != nil {
		t.Fatalf("marshal envelope: %v", err)
	}
	return newFakeDeliveryMsg(SubjectProductCategoryUpdated, raw, 1)
}

type recordingBatchHandler struct {
	mu               sync.Mutex
	batches          [][]indexer.ProductBatchEvent
	orderLog         []string
	singleUpserts    []string
	singleDeletes    []string
	processedEvents  map[string]bool
	failBatchOnce    bool
	failBatchAlways  bool
	poisonProductIDs map[string]error
	batchDoneCh      chan int
}

func newRecordingBatchHandler() *recordingBatchHandler {
	return &recordingBatchHandler{
		processedEvents:  make(map[string]bool),
		poisonProductIDs: make(map[string]error),
		batchDoneCh:      make(chan int, 32),
	}
}

func (h *recordingBatchHandler) HandleProductBatch(_ context.Context, events []indexer.ProductBatchEvent) error {
	h.mu.Lock()
	cp := append([]indexer.ProductBatchEvent(nil), events...)
	h.batches = append(h.batches, cp)
	h.orderLog = append(h.orderLog, fmt.Sprintf("batch:%d", len(events)))
	shouldFail := h.failBatchAlways
	if h.failBatchOnce {
		h.failBatchOnce = false
		shouldFail = true
	}
	var poisonErr error
	for _, ev := range events {
		pid := ev.ProductID
		if ev.Kind == indexer.ProductBatchUpsert {
			pid = ev.Upsert.ProductID
		}
		if err, bad := h.poisonProductIDs[pid]; bad {
			poisonErr = err
			break
		}
	}
	if shouldFail || poisonErr != nil {
		h.mu.Unlock()
		select {
		case h.batchDoneCh <- len(events):
		default:
		}
		if poisonErr != nil {
			return poisonErr
		}
		return errors.New("simulated batch meili failure")
	}
	for _, ev := range events {
		if ev.EventID != "" {
			h.processedEvents[ev.EventID] = true
		}
	}
	h.mu.Unlock()
	select {
	case h.batchDoneCh <- len(events):
	default:
	}
	return nil
}

func (h *recordingBatchHandler) HandleProductUpserted(_ context.Context, eventID string, in indexer.ProductUpsertInput) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err, bad := h.poisonProductIDs[in.ProductID]; bad {
		return err
	}
	if h.processedEvents[eventID] {
		return nil
	}
	h.processedEvents[eventID] = true
	h.singleUpserts = append(h.singleUpserts, in.ProductID)
	h.orderLog = append(h.orderLog, "single-upsert:"+in.ProductID)
	return nil
}

func (h *recordingBatchHandler) HandleProductDeleted(_ context.Context, eventID, productID, _ string, _ time.Time) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err, bad := h.poisonProductIDs[productID]; bad {
		return err
	}
	if h.processedEvents[eventID] {
		return nil
	}
	h.processedEvents[eventID] = true
	h.singleDeletes = append(h.singleDeletes, productID)
	h.orderLog = append(h.orderLog, "single-delete:"+productID)
	return nil
}

func (h *recordingBatchHandler) HandleCategoryUpdated(_ context.Context, eventID string, in indexer.CategoryUpdateInput) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.processedEvents[eventID] = true
	h.orderLog = append(h.orderLog, "category:"+in.CategoryID)
	return nil
}

func (h *recordingBatchHandler) HandleShopReviewed(context.Context, string, indexer.ShopReviewedInput) error {
	return nil
}

func (h *recordingBatchHandler) HandleShopStatusChanged(context.Context, string, indexer.ShopStatusChangedInput) error {
	return nil
}

func waitMsgDone(t *testing.T, m *fakeDeliveryMsg, timeout time.Duration) {
	t.Helper()
	select {
	case <-m.doneCh:
	case <-time.After(timeout):
		t.Fatalf("timed out waiting for message %s to be acked/naked", m.subject)
	}
}

func TestConsumer_BatchFlushBySizeAndByTimer(t *testing.T) {
	t.Run("flushes immediately on reaching batchMaxSize without waiting for timer", func(t *testing.T) {
		h := newRecordingBatchHandler()
		c := NewConsumer(nil, &stubDLQPub{}, &stubDLQStore{}, h, nil, "NEXUSMART")
		c.SetBatchConfig(5, 5*time.Second)

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 16)

		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		msgs := make([]*fakeDeliveryMsg, 5)
		start := time.Now()
		for i := 0; i < 5; i++ {
			msgs[i] = makeProductUpsertMsg(t, fmt.Sprintf("ev-sz-%d", i), fmt.Sprintf("p-%d", i), "Ao", 1)
			ch <- msgs[i]
		}

		for _, m := range msgs {
			waitMsgDone(t, m, time.Second)
			if !m.isAcked() {
				t.Fatalf("expected message acked after size flush")
			}
		}
		if elapsed := time.Since(start); elapsed >= time.Second {
			t.Fatalf("size-triggered flush waited too long (%v); expected immediate flush without 5s timer", elapsed)
		}

		close(stopCh)
		<-done

		h.mu.Lock()
		defer h.mu.Unlock()
		if len(h.batches) != 1 || len(h.batches[0]) != 5 {
			t.Fatalf("expected 1 batch of 5, got %d batches", len(h.batches))
		}
	})

	t.Run("flushes partial batch on timer expiry under low load", func(t *testing.T) {
		h := newRecordingBatchHandler()
		c := NewConsumer(nil, &stubDLQPub{}, &stubDLQStore{}, h, nil, "NEXUSMART")
		c.SetBatchConfig(100, 60*time.Millisecond)

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 16)

		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		msgs := []*fakeDeliveryMsg{
			makeProductUpsertMsg(t, "ev-tm-1", "p-1", "Ao 1", 1),
			makeProductDeleteMsg(t, "ev-tm-2", "p-2", 1),
			makeProductUpsertMsg(t, "ev-tm-3", "p-3", "Ao 3", 1),
		}
		start := time.Now()
		for _, m := range msgs {
			ch <- m
		}

		for _, m := range msgs {
			waitMsgDone(t, m, time.Second)
			if !m.isAcked() {
				t.Fatalf("expected message acked after timer flush")
			}
		}
		if elapsed := time.Since(start); elapsed < 40*time.Millisecond || elapsed > 800*time.Millisecond {
			t.Fatalf("unexpected timer flush duration: %v", elapsed)
		}

		close(stopCh)
		<-done

		h.mu.Lock()
		defer h.mu.Unlock()
		if len(h.batches) != 1 || len(h.batches[0]) != 3 {
			t.Fatalf("expected 1 timer-flushed batch of 3, got %d batches", len(h.batches))
		}
	})
}

func TestConsumer_PoisonBatchFallsBackPerEventAndRoutesBadEventToDLQ(t *testing.T) {
	dlqPub := &stubDLQPub{}
	dlqStore := &stubDLQStore{}
	h := newRecordingBatchHandler()
	h.poisonProductIDs["p-poison"] = errors.New("meilisearch task failed: invalid_document_id")

	c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
	c.SetMaxAttempts(3)
	c.SetBatchConfig(3, 5*time.Second)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stopCh := make(chan struct{})
	ch := make(chan deliveryMsg, 16)

	done := make(chan struct{})
	go func() {
		defer close(done)
		c.runBatchLoop(ctx, stopCh, ch, h)
	}()

	// Delivery 1: batch of [good1, poison(attempt=1), good2] -> batch fails -> fallback 1-by-1:
	// good1 & good2 succeed and Ack; poison gets NakWithDelay (attempt 1 < maxAttempts 3).
	mGood1 := makeProductUpsertMsg(t, "ev-good-1", "p-good-1", "Good 1", 1)
	mPoison1 := makeProductUpsertMsg(t, "ev-poison", "p-poison", "Poison", 1)
	mGood2 := makeProductDeleteMsg(t, "ev-good-2", "p-good-2", 1)
	ch <- mGood1
	ch <- mPoison1
	ch <- mGood2

	waitMsgDone(t, mGood1, time.Second)
	waitMsgDone(t, mPoison1, time.Second)
	waitMsgDone(t, mGood2, time.Second)

	if !mGood1.isAcked() || mGood1.nakCount() != 0 {
		t.Fatalf("good1 should be acked via per-event fallback, acked=%v naks=%d", mGood1.isAcked(), mGood1.nakCount())
	}
	if !mGood2.isAcked() || mGood2.nakCount() != 0 {
		t.Fatalf("good2 should be acked via per-event fallback, acked=%v naks=%d", mGood2.isAcked(), mGood2.nakCount())
	}
	if mPoison1.isAcked() || mPoison1.nakCount() != 1 {
		t.Fatalf("poison attempt 1 should be nakked (not acked), acked=%v naks=%d", mPoison1.isAcked(), mPoison1.nakCount())
	}
	if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
		t.Fatalf("attempt 1 must not DLQ before maxAttempts")
	}

	// Delivery at maxAttempts=3 (redelivered alone): batch fails -> fallback routes to DLQ and Acks!
	c.SetBatchConfig(1, 50*time.Millisecond) // note: worker already running with maxSize=3, timer handles single msg!
	// Use a fresh worker with short timer to simulate redelivery of the isolated poison message at attempt 3.
	close(stopCh)
	<-done

	c2 := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
	c2.SetMaxAttempts(3)
	c2.SetBatchConfig(10, 30*time.Millisecond)
	stopCh2 := make(chan struct{})
	ch2 := make(chan deliveryMsg, 4)
	done2 := make(chan struct{})
	go func() {
		defer close(done2)
		c2.runBatchLoop(ctx, stopCh2, ch2, h)
	}()

	mPoison3 := makeProductUpsertMsg(t, "ev-poison", "p-poison", "Poison", 3)
	ch2 <- mPoison3
	waitMsgDone(t, mPoison3, time.Second)

	close(stopCh2)
	<-done2

	if !mPoison3.isAcked() {
		t.Fatalf("poison message at maxAttempts must be acked after DLQ persistence")
	}
	if len(dlqStore.rows) != 1 || dlqStore.rows[0].EventID != "ev-poison" {
		t.Fatalf("expected ev-poison in dead_letter_events, got %+v", dlqStore.rows)
	}
	if len(dlqPub.msgs) != 1 {
		t.Fatalf("expected 1 message published to NEXUSMART_DLQ, got %d", len(dlqPub.msgs))
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.processedEvents["ev-good-1"] || !h.processedEvents["ev-good-2"] {
		t.Fatalf("good events must be recorded in processed_events: %+v", h.processedEvents)
	}
	if h.processedEvents["ev-poison"] {
		t.Fatalf("poison event must NOT be recorded in processed_events")
	}
}

func TestConsumer_CategoryUpdatedBarrierPreservesStreamOrder(t *testing.T) {
	h := newRecordingBatchHandler()
	c := NewConsumer(nil, &stubDLQPub{}, &stubDLQStore{}, h, nil, "NEXUSMART")
	c.SetBatchConfig(100, 50*time.Millisecond)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stopCh := make(chan struct{})
	ch := make(chan deliveryMsg, 16)

	done := make(chan struct{})
	go func() {
		defer close(done)
		c.runBatchLoop(ctx, stopCh, ch, h)
	}()

	m1 := makeProductUpsertMsg(t, "ev-ord-1", "p-1", "Before Cat", 1)
	mCat := makeCategoryUpdatedMsg(t, "ev-ord-cat", "cat-1")
	m2 := makeProductUpsertMsg(t, "ev-ord-2", "p-2", "After Cat", 1)
	ch <- m1
	ch <- mCat
	ch <- m2

	waitMsgDone(t, m1, time.Second)
	waitMsgDone(t, mCat, time.Second)
	waitMsgDone(t, m2, time.Second)

	close(stopCh)
	<-done

	h.mu.Lock()
	order := append([]string(nil), h.orderLog...)
	h.mu.Unlock()

	want := []string{"batch:1", "category:cat-1", "batch:1"}
	if !slices.Equal(order, want) {
		t.Fatalf("stream order broken around category_updated: got %v, want %v", order, want)
	}
}

type fakeJetStreamForUpgrade struct {
	nats.JetStreamContext
	mu         sync.Mutex
	existing   map[string]*nats.ConsumerInfo
	updated    map[string]*nats.ConsumerConfig
	subscribed map[string]int
}

func (f *fakeJetStreamForUpgrade) ConsumerInfo(_ string, consumer string, _ ...nats.JSOpt) (*nats.ConsumerInfo, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if info, ok := f.existing[consumer]; ok {
		cp := *info
		return &cp, nil
	}
	return nil, nats.ErrConsumerNotFound
}

func (f *fakeJetStreamForUpgrade) UpdateConsumer(_ string, cfg *nats.ConsumerConfig, _ ...nats.JSOpt) (*nats.ConsumerInfo, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := *cfg
	f.updated[cfg.Durable] = &cp
	if info, ok := f.existing[cfg.Durable]; ok {
		info.Config = cp
		ret := *info
		return &ret, nil
	}
	return &nats.ConsumerInfo{Config: cp}, nil
}

func (f *fakeJetStreamForUpgrade) QueueSubscribe(subj, queue string, _ nats.MsgHandler, opts ...nats.SubOpt) (*nats.Subscription, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.subscribed[subj+"|"+queue]++
	_ = opts
	return nil, nil
}

func TestConsumer_UpgradesExistingProductDurableMaxAckPendingInPlace(t *testing.T) {
	js := &fakeJetStreamForUpgrade{
		existing: map[string]*nats.ConsumerInfo{
			DefaultProductDurable: {
				Name: DefaultProductDurable,
				Config: nats.ConsumerConfig{
					Durable:        DefaultProductDurable,
					DeliverSubject: "_INBOX.existing",
					DeliverGroup:   DefaultProductQueue,
					DeliverPolicy:  nats.DeliverAllPolicy,
					AckPolicy:      nats.AckExplicitPolicy,
					AckWait:        ackWait,
					MaxDeliver:     defaultMaxDeliverAttempts + 1,
					MaxAckPending:  4,
				},
			},
			DefaultUserDurable: {
				Name: DefaultUserDurable,
				Config: nats.ConsumerConfig{
					Durable:        DefaultUserDurable,
					DeliverSubject: "_INBOX.user",
					DeliverGroup:   DefaultUserQueue,
					DeliverPolicy:  nats.DeliverAllPolicy,
					AckPolicy:      nats.AckExplicitPolicy,
					AckWait:        ackWait,
					MaxDeliver:     defaultMaxDeliverAttempts + 1,
					MaxAckPending:  4,
				},
			},
		},
		updated:    make(map[string]*nats.ConsumerConfig),
		subscribed: make(map[string]int),
	}

	c := NewConsumer(js, nil, nil, newRecordingBatchHandler(), nil, "NEXUSMART")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	if err := c.Start(ctx); err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _ = c.Stop() }()

	js.mu.Lock()
	defer js.mu.Unlock()

	prodUpd, ok := js.updated[DefaultProductDurable]
	if !ok {
		t.Fatalf("expected UpdateConsumer called for %s", DefaultProductDurable)
	}
	if prodUpd.MaxAckPending != defaultProductBatchSize {
		t.Fatalf("updated %s MaxAckPending = %d, want %d", DefaultProductDurable, prodUpd.MaxAckPending, defaultProductBatchSize)
	}
	if prodUpd.DeliverSubject != "_INBOX.existing" || prodUpd.DeliverGroup != DefaultProductQueue || prodUpd.DeliverPolicy != nats.DeliverAllPolicy {
		t.Fatalf("UpdateConsumer must preserve existing push subscription identity: %+v", prodUpd)
	}
	if _, touchedUser := js.updated[DefaultUserDurable]; touchedUser {
		t.Fatalf("%s must remain at MaxAckPending=4 without unnecessary update", DefaultUserDurable)
	}
}

func TestConsumer_NonBatchHandlerKeepsK2MaxAckPending4(t *testing.T) {
	js := &fakeJetStreamForUpgrade{
		existing: map[string]*nats.ConsumerInfo{
			DefaultProductDurable: {
				Name: DefaultProductDurable,
				Config: nats.ConsumerConfig{
					Durable:       DefaultProductDurable,
					DeliverGroup:  DefaultProductQueue,
					DeliverPolicy: nats.DeliverAllPolicy,
					AckPolicy:     nats.AckExplicitPolicy,
					AckWait:       ackWait,
					MaxDeliver:    defaultMaxDeliverAttempts + 1,
					MaxAckPending: 4,
				},
			},
		},
		updated:    make(map[string]*nats.ConsumerConfig),
		subscribed: make(map[string]int),
	}

	c := NewConsumer(js, nil, nil, &stubEventHandler{}, nil, "NEXUSMART")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	if err := c.Start(ctx); err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	defer func() { _ = c.Stop() }()

	js.mu.Lock()
	defer js.mu.Unlock()
	if len(js.updated) != 0 {
		t.Fatalf("non-batch EventHandler must preserve K2 MaxAckPending=4 without updates, got %+v", js.updated)
	}
}

func TestConsumer_PermanentPayloadAndMalformedJSONAndShutdownHygiene(t *testing.T) {
	t.Run("permanent payload error in batch isolates bad event directly to DLQ on attempt 1", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := newRecordingBatchHandler()
		h.poisonProductIDs["p-perm"] = fmt.Errorf("%w: negative price", indexer.ErrPermanentPayload)

		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
		c.SetBatchConfig(3, 5*time.Second)

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 8)
		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		m1 := makeProductUpsertMsg(t, "ev-ok-1", "p-ok-1", "OK 1", 1)
		mBad := makeProductUpsertMsg(t, "ev-perm-bad", "p-perm", "Bad", 1)
		m2 := makeProductUpsertMsg(t, "ev-ok-2", "p-ok-2", "OK 2", 1)
		ch <- m1
		ch <- mBad
		ch <- m2

		waitMsgDone(t, m1, time.Second)
		waitMsgDone(t, mBad, time.Second)
		waitMsgDone(t, m2, time.Second)
		close(stopCh)
		<-done

		if !m1.isAcked() || !m2.isAcked() || !mBad.isAcked() {
			t.Fatalf("expected all messages acked (good=Ack, permanent=DLQ+Ack)")
		}
		if len(dlqStore.rows) != 1 || dlqStore.rows[0].EventID != "ev-perm-bad" || len(dlqPub.msgs) != 1 {
			t.Fatalf("expected permanent payload event in DLQ immediately, got db=%+v nats=%d", dlqStore.rows, len(dlqPub.msgs))
		}
	})

	t.Run("malformed JSON interleaved in batch goes directly to DLQ without splitting valid batch", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := newRecordingBatchHandler()
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
		c.SetBatchConfig(2, 5*time.Second)

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 8)
		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		m1 := makeProductUpsertMsg(t, "ev-m-1", "p-m-1", "Good 1", 1)
		mCorrupt := newFakeDeliveryMsg(SubjectProductUpserted, []byte(`{corrupt`), 1)
		m2 := makeProductUpsertMsg(t, "ev-m-2", "p-m-2", "Good 2", 1)
		ch <- m1
		ch <- mCorrupt
		ch <- m2

		waitMsgDone(t, mCorrupt, time.Second)
		waitMsgDone(t, m1, time.Second)
		waitMsgDone(t, m2, time.Second)
		close(stopCh)
		<-done

		if len(dlqStore.rows) != 1 || len(dlqPub.msgs) != 1 {
			t.Fatalf("expected corrupt JSON routed to DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
		h.mu.Lock()
		defer h.mu.Unlock()
		if len(h.batches) != 1 || len(h.batches[0]) != 2 {
			t.Fatalf("expected the 2 valid messages flushed together in 1 batch, got %d batches", len(h.batches))
		}
	})

	t.Run("shutdown cancellation leaves buffered messages unacked with zero Nak and zero DLQ (E1)", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := newRecordingBatchHandler()
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
		c.SetBatchConfig(100, 5*time.Second)

		ctx, cancel := context.WithCancel(context.Background())
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 4)
		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		m1 := makeProductUpsertMsg(t, "ev-shut-1", "p-shut-1", "Pending", 1)
		ch <- m1
		time.Sleep(20 * time.Millisecond)

		cancel()
		close(stopCh)
		<-done

		if m1.isAcked() || m1.nakCount() != 0 {
			t.Fatalf("E1 shutdown violation: pending message must be neither acked nor nakked, acked=%v naks=%d", m1.isAcked(), m1.nakCount())
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("E1 shutdown violation: must never write DLQ on shutdown")
		}
	})

	t.Run("unrelated product subject with malformed payload is Acked without DLQ while valid product events still batch", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := newRecordingBatchHandler()
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
		c.SetBatchConfig(10, 40*time.Millisecond)

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 8)
		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		m1 := makeProductUpsertMsg(t, "ev-unrel-1", "p-unrel-1", "Good 1", 1)
		mUnrelated := newFakeDeliveryMsg("product.reviewed", []byte(`{corrupt-not-for-search`), 1)
		m2 := makeProductUpsertMsg(t, "ev-unrel-2", "p-unrel-2", "Good 2", 1)
		ch <- m1
		ch <- mUnrelated
		ch <- m2

		waitMsgDone(t, mUnrelated, time.Second)
		waitMsgDone(t, m1, time.Second)
		waitMsgDone(t, m2, time.Second)
		close(stopCh)
		<-done

		if !mUnrelated.isAcked() || mUnrelated.nakCount() != 0 {
			t.Fatalf("unrelated product.reviewed must be Acked without Nak: acked=%v naks=%d", mUnrelated.isAcked(), mUnrelated.nakCount())
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("unrelated product.reviewed must never route to DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
		h.mu.Lock()
		defer h.mu.Unlock()
		if len(h.batches) != 1 || len(h.batches[0]) != 2 {
			t.Fatalf("expected 2 valid product.upserted events flushed in 1 batch, got %d batches", len(h.batches))
		}
	})

	t.Run("custom product subject with handled product.upserted event_type batches while unrelated event_type Acks without DLQ", func(t *testing.T) {
		dlqPub := &stubDLQPub{}
		dlqStore := &stubDLQStore{}
		h := newRecordingBatchHandler()
		c := NewConsumer(nil, dlqPub, dlqStore, h, nil, "NEXUSMART")
		c.SetBatchConfig(10, 40*time.Millisecond)

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		stopCh := make(chan struct{})
		ch := make(chan deliveryMsg, 8)
		done := make(chan struct{})
		go func() {
			defer close(done)
			c.runBatchLoop(ctx, stopCh, ch, h)
		}()

		m1 := makeProductUpsertMsg(t, "ev-iso-1", "p-iso-1", "Iso 1", 1)
		m1.subject = "product.e1iso_batch1"
		reviewedRaw, err := json.Marshal(Envelope{
			EventID:    "ev-reviewed-1",
			EventType:  "product.reviewed",
			OccurredAt: time.Now().UTC(),
			Payload:    json.RawMessage(`{"product_id":"p-rev-1"}`),
		})
		if err != nil {
			t.Fatalf("marshal reviewed envelope: %v", err)
		}
		mReviewed := newFakeDeliveryMsg("product.reviewed", reviewedRaw, 1)
		m2 := makeProductUpsertMsg(t, "ev-iso-2", "p-iso-2", "Iso 2", 1)
		m2.subject = "product.e1iso_batch1"

		ch <- m1
		ch <- mReviewed
		ch <- m2

		waitMsgDone(t, mReviewed, time.Second)
		waitMsgDone(t, m1, time.Second)
		waitMsgDone(t, m2, time.Second)
		close(stopCh)
		<-done

		if !mReviewed.isAcked() || mReviewed.nakCount() != 0 {
			t.Fatalf("unrelated product.reviewed must be Acked without Nak: acked=%v naks=%d", mReviewed.isAcked(), mReviewed.nakCount())
		}
		if !m1.isAcked() || !m2.isAcked() {
			t.Fatalf("custom-subject handled events must be Acked: m1=%v m2=%v", m1.isAcked(), m2.isAcked())
		}
		if len(dlqStore.rows) != 0 || len(dlqPub.msgs) != 0 {
			t.Fatalf("must never route unrelated or valid custom-subject events to DLQ, got db=%d nats=%d", len(dlqStore.rows), len(dlqPub.msgs))
		}
		h.mu.Lock()
		defer h.mu.Unlock()
		if len(h.batches) != 1 || len(h.batches[0]) != 2 {
			t.Fatalf("expected 2 custom-subject product.upserted events flushed in 1 batch, got %d batches", len(h.batches))
		}
	})
}
