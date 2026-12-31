package store

import (
	"context"
	"slices"
	"sort"
	"strings"

	"github.com/apv022/sol/sdk/go/crdt"
	"github.com/apv022/sol/sdk/go/sol"
)

// offer is a course one person may take from another.
type offer struct {
	Blob     string
	Meta     Meta
	at       crdt.Stamp // of the latest offer
	withdrew crdt.Stamp
}

func (o *offer) live() bool { return !o.at.IsZero() && o.withdrew.Less(o.at) }

// Offer is a course shared with me, or by me.
type Offer struct {
	Person string `json:"person"`
	Name   string `json:"name"`
	Key    string `json:"key"`
	Blob   string `json:"blob"`
	At     int64  `json:"at"`
	Meta
	// State says how a received course compares with the library: "new", "update", "have".
	State string `json:"state,omitempty"`
}

func (s *Store) takeOffer(all map[string]map[string]*offer, person string, b body, st crdt.Stamp) bool {
	if b.Key == "" || len(b.Key) > 400 || b.Type != "offer" && b.Type != "withdraw" ||
		b.Type == "offer" && (!sol.ValidHash(b.Blob) || b.Meta == nil) {
		return false
	}
	m := all[person]
	if m == nil {
		m = map[string]*offer{}
		all[person] = m
	}
	o := m[b.Key]
	if o == nil {
		if len(m) >= 5000 {
			return false
		}
		o = &offer{}
		m[b.Key] = o
	}
	if b.Type == "withdraw" {
		if o.withdrew.Less(st) {
			o.withdrew = st
		}
	} else if o.at.Less(st) {
		o.at, o.Blob, o.Meta = st, b.Blob, b.Meta.Clip()
	}
	return true
}

// Share lets the people take the version of a course that is in the library now. Each person has a feed of their own,
// so nobody sees what others were given.
func (s *Store) Share(ctx context.Context, key string, people []string) error {
	s.write.Lock()
	defer s.write.Unlock()
	c, err := s.Course(key)
	if err != nil {
		return err
	}
	contacts, err := s.contacts(ctx)
	if err != nil {
		return err
	}
	for _, p := range people {
		if _, ok := contacts[p]; !ok {
			return sol.Errorf("bad_request", "that is not one of your contacts in Sol")
		}
	}
	for _, p := range people {
		feed := feedShared + p
		s.mu.RLock()
		old := s.offers[p][key]
		same := old != nil && old.live() && old.Blob == c.Blob
		var release []string
		if old != nil && old.live() && !same {
			release = s.spare(p, key, old.Blob)
		}
		s.mu.RUnlock()
		if !same {
			m := c.Meta
			if err := s.append(ctx, feed, body{Type: "offer", Key: key, Blob: c.Blob, Meta: &m, Release: release}); err != nil {
				return err
			}
		}
		if err := s.api.Share(ctx, sol.ShareRequest{Feed: feed, People: []string{p}, Mode: sol.ModeRead}); err != nil {
			return err
		}
	}
	return nil
}

// spare is the blob, unless another live offer to the same person holds the same one. Call with s.mu held.
func (s *Store) spare(person, key, blob string) []string {
	for k, o := range s.offers[person] {
		if k != key && o.live() && o.Blob == blob {
			return nil
		}
	}
	return []string{blob}
}

// Unshare takes a course back from people. A copy they already took is theirs. With no people it is everyone.
func (s *Store) Unshare(ctx context.Context, key string, people []string) ([]string, error) {
	s.write.Lock()
	defer s.write.Unlock()
	s.mu.RLock()
	var from []string
	for p, m := range s.offers {
		if o := m[key]; o != nil && o.live() && (len(people) == 0 || slices.Contains(people, p)) {
			from = append(from, p)
		}
	}
	s.mu.RUnlock()
	sort.Strings(from)
	for _, p := range from {
		s.mu.RLock()
		release := s.spare(p, key, s.offers[p][key].Blob)
		s.mu.RUnlock()
		if err := s.append(ctx, feedShared+p, body{Type: "withdraw", Key: key, Release: release}); err != nil {
			return nil, err
		}
		s.mu.RLock()
		left := 0
		for _, o := range s.offers[p] {
			if o.live() {
				left++
			}
		}
		s.mu.RUnlock()
		if left == 0 {
			if err := s.api.Unshare(ctx, sol.ShareRequest{Feed: feedShared + p, People: []string{p}, Mode: sol.ModeRead}); err != nil {
				return nil, err
			}
		}
	}
	return from, nil
}

func (s *Store) contacts(ctx context.Context) (map[string]sol.Contact, error) {
	list, err := s.api.People(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string]sol.Contact{}
	for _, c := range list {
		out[c.ID] = c
	}
	return out, nil
}

// Person finds a contact by id, by address name or by the name shown.
func (s *Store) Person(ctx context.Context, who string) (sol.Contact, error) {
	all, err := s.contacts(ctx)
	if err != nil {
		return sol.Contact{}, err
	}
	if c, ok := all[who]; ok {
		return c, nil
	}
	var hit []sol.Contact
	for _, c := range all {
		if strings.EqualFold(c.Petname, who) || strings.EqualFold(c.DisplayName(), who) {
			hit = append(hit, c)
		}
	}
	switch len(hit) {
	case 1:
		return hit[0], nil
	case 0:
		return sol.Contact{}, sol.Errorf("not_found", "no contact in Sol is called “"+who+"”")
	}
	return sol.Contact{}, sol.Errorf("conflict", "more than one contact is called “"+who+"”; use the id from sol people")
}

func (s *Store) offersOf(ctx context.Context, all map[string]map[string]*offer) ([]Offer, error) {
	names, err := s.contacts(ctx)
	if err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Offer{}
	for p, m := range all {
		c, ok := names[p]
		if !ok {
			continue
		}
		for k, o := range m {
			if o.live() {
				out = append(out, Offer{Person: p, Name: c.DisplayName(), Key: k, Blob: o.Blob, At: o.at.Wall, Meta: o.Meta})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		return a.Title < b.Title || a.Title == b.Title && (a.Name < b.Name || a.Name == b.Name && a.Key < b.Key)
	})
	return out, nil
}

// Shared lists what I share, one row per course and person.
func (s *Store) Shared(ctx context.Context) ([]Offer, error) { return s.offersOf(ctx, s.offers) }

// Received lists what contacts share with me.
func (s *Store) Received(ctx context.Context) ([]Offer, error) {
	out, err := s.offersOf(ctx, s.received)
	if err != nil {
		return nil, err
	}
	have := s.Library()
	for i := range out {
		out[i].State = "new"
		for _, c := range have {
			if c.Blob == out[i].Blob || c.Previous != nil && c.Previous.Blob == out[i].Blob {
				out[i].State = "have"
				break
			}
			if c.ID == out[i].ID {
				out[i].State = "update"
			}
		}
	}
	return out, nil
}
