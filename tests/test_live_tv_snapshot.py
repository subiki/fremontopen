from datetime import datetime, timezone
import unittest
from unittest.mock import patch
from scripts.live_tv_snapshot import project, Stop, Client, main, live_ranks, official_final_ranks, event_records, add_observed_times, load_event_catalog

def participant(i, name, seed):
    return {"id":str(i), "attributes":{"name":name,"seed":seed,"misc":"never export"}}
def match(i, p1, p2, order, rnd=1, state="open"):
    return {"id":str(i), "attributes":{"identifier":f"M{i}","round":rnd,"state":state,"suggested_play_order":order,"relationships":{"player1":{"data":{"id":str(p1)}},"player2":{"data":{"id":str(p2)}}}}}
def stations(assigned=None):
    return [{"id":str(i),"attributes":{"name":f"Table {i}","match_id":(assigned or {}).get(i),"details":"never export"}} for i in range(1,5)]

class TVTests(unittest.TestCase):
    def setUp(self):
        self.people=[participant(i, f"Player {i}", i) for i in range(1,9)]
        self.now=datetime(2026,12,26,21,tzinfo=timezone.utc)
    def get(self, matches, station_data=None):
        return project(self.people,matches,stations() if station_data is None else station_data,self.now,3)
    def test_authoritative_table_and_ready(self):
        s=self.get([match(10,1,2,2),match(11,3,4,3),match(12,5,6,1),match(13,7,8,0,state="pending")],stations({2:10}))
        self.assertEqual(s["tables"][1]["match"]["players"][0],{"name":"Player 1","seed":1,"rank":1})
        self.assertEqual([m["match"] for m in s["ready"]],["M13","M12","M11"])
        self.assertEqual(s["tables"][0]["status"],"available")
        self.assertNotIn("never export",str(s))
    def test_station_queue_after_reassignment(self):
        s=self.get([match(10,1,2,1),match(11,3,4,3,state="pending"),
                    match(12,5,6,5,state="pending"),match(13,7,8,7),
                    match(14,3,1,9,state="pending"),match(15,3,99,11,state="pending")],
                   stations({1:10,3:13}))
        self.assertEqual([m["match"] for m in s["ready"]],["M11","M12"])
        self.assertEqual(s["tables"][2]["match"]["match"],"M13")
    def test_pending_without_start_not_called(self):
        s=self.get([match(10,1,2,1,state="pending")])
        self.assertEqual(s["phase"],"pre-start")
        self.assertEqual(s["ready"],[])
    def test_payment_mark_is_not_published(self):
        self.people[0]=participant(1,"Player 1* ",1)
        self.people[1]=participant(2,"A*B",2)
        s=self.get([match(10,1,2,1)],stations({1:10}))
        self.assertEqual([p["name"] for p in s["tables"][0]["match"]["players"]],["Player 1","A*B"])
    def test_standings_include_all_registered_players_and_tied_rank(self):
        m=match(11,1,2,1,state="complete")
        m["attributes"]["winner_id"]="1"
        s=self.get([m])
        self.assertEqual(len(s["standings"]),8)
        self.assertEqual(s["standings"][0],{"name":"Player 1","rank":1,"today_wins":1,"today_losses":0})
        self.assertEqual(s["standings"][-1],{"name":"Player 2","rank":8,"today_wins":0,"today_losses":1})
        self.assertTrue(all(set(p)=={"name","rank","today_wins","today_losses"} for p in s["standings"]))
        m["attributes"]["winner_id"]=None
        self.assertTrue(all(p["rank"] is None for p in self.get([m])["standings"]))
    def test_resumed_main_entrypoint_no_network(self):
        resources={"matches":[match(10,1,2,1,state="complete")],
                   "participants":self.people,"stations":stations()}
        with patch("sys.argv",["collector","--upload","offline","--output","offline.json","--used-before","60"]), \
             patch.dict("os.environ",{"CHALLONGE_API_KEY":"test"}), \
             patch("scripts.live_tv_snapshot.utcnow",return_value=self.now), \
             patch.object(Client,"list",side_effect=lambda name:resources[name]), \
             patch("scripts.live_tv_snapshot.publish") as publish:
            main()
        payload=publish.call_args.args[0]
        self.assertEqual(payload["calls"],60)
        self.assertEqual(payload["refresh_seconds"],60)
        self.assertEqual(payload["phase"],"complete")
    def test_resumed_budget(self):
        self.assertEqual(Client("test", 31).used,31)
        with self.assertRaises(Stop):
            Client("test", 650)
    def test_live_rank_ties_and_losses(self):
        def result(i, p1, p2, winner):
            m=match(i,p1,p2,i,state="complete")
            m["attributes"]["winner_id"]=winner
            return m
        players={str(i):{} for i in range(1,7)}
        matches=[result(11,1,4,1),result(12,2,5,2),result(13,3,6,3),
                 result(14,1,2,1),result(15,4,5,4)]
        matches[-1]["attributes"]["round"]=-1
        self.assertEqual(live_ranks(players,matches),{"1":1,"2":3,"3":1,"4":3,"5":6,"6":3})
        # Invalid result does not advertise unsupported ranks.
        matches[0]["attributes"]["winner_id"]=None
        self.assertEqual(live_ranks(players,matches),{})
    def test_b_side_final_ties_then_winner_advances_regardless_of_wins(self):
        players={str(i):{} for i in range(1,5)}
        def result(i,p1,p2,winner,rnd):
            m=match(i,p1,p2,i,rnd=rnd,state="complete")
            m["attributes"]["winner_id"]=winner
            return m
        # Campbell undefeated, Jason and Dani each have one loss.
        matches=[result(1,1,2,1,1),result(2,1,3,1,1),result(3,3,4,3,1),result(4,3,4,3,-1)]
        self.assertEqual(live_ranks(players,matches),{"1":1,"2":2,"3":2,"4":4})
        matches.append(result(5,2,3,2,-2))
        self.assertEqual(live_ranks(players,matches),{"1":1,"2":2,"3":3,"4":4})
        matches.append(result(6,1,2,1,3))
        self.assertEqual(live_ranks(players,matches),{"1":1,"2":2,"3":3,"4":4})
    def test_final_rank_uses_provider_complete_roster_only(self):
        people=[participant(i,f"Player {i}",i) for i in range(1,5)]
        for p,rank in zip(people,[1,2,3,3]):
            p["attributes"]["final_rank"]=rank
        players={str(i):{} for i in range(1,5)}
        self.assertEqual(official_final_ranks(people,players),{"1":1,"2":2,"3":3,"4":3})
        m=match(10,1,2,1,state="complete")
        m["attributes"]["winner_id"]="1"
        s=project(people,[m],stations(),self.now,3)
        self.assertEqual(s["rank_source"],"challonge-final")
        self.assertEqual([(p["name"],p["rank"]) for p in s["standings"]],[(f"Player {i}",r) for i,r in enumerate([1,2,3,3],1)])
        active=project(people,[m,match(11,3,4,2)],stations(),self.now,3)
        self.assertEqual(active["rank_source"],"bracket-position")
        people[-1]["attributes"]["final_rank"]=99
        self.assertEqual(official_final_ranks(people,players),{})
    def test_observed_assignment_and_ready_timelines_reset_on_gap_or_reassignment(self):
        from datetime import timedelta
        m1,m2=match(10,1,2,1),match(11,3,4,2)
        first=add_observed_times(self.get([m1,m2],stations({1:10})),None)
        second=add_observed_times(project(self.people,[m1,m2],stations({1:10}),self.now+timedelta(seconds=60),5),first)
        self.assertEqual(second["tables"][0]["match"]["observed_since"],first["as_of"])
        self.assertEqual(second["ready"][0]["observed_since"],first["as_of"])
        third=add_observed_times(project(self.people,[m1,m2],stations({2:10}),self.now+timedelta(seconds=120),7),second)
        self.assertEqual(third["tables"][1]["match"]["observed_since"],third["as_of"])
        gap=add_observed_times(project(self.people,[m1,m2],stations({2:10}),self.now+timedelta(seconds=300),9),third)
        self.assertEqual(gap["ready"][0]["observed_since"],gap["as_of"])
    def test_event_registry_rejects_archive_and_unregistered(self):
        with self.assertRaises(Stop):
            load_event_catalog("4bs8ball122626","frontend/public/tv/events.json")
        import json,tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"events.json"
            p.write_text(json.dumps({"schema":1,"events":[]}))
            with self.assertRaises(Stop):
                load_event_catalog("4bs9ball010227",p)
    def test_event_registry_validates_registered_future_event(self):
        import json,tempfile
        from pathlib import Path
        e={"slug":"4bs9ball010227","starts_at":"2027-01-02T12:00:00-08:00",
           "collection_start":"2027-01-02T12:45:00-08:00","collection_end":"2027-01-02T19:00:00-08:00",
           "ball":9,"race_a":3,"race_b":2,"break_rule":"Loser breaks"}
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"events.json"
            p.write_text(json.dumps({"schema":1,"events":[e]}))
            config,start,end=load_event_catalog(e["slug"],p)
            self.assertEqual(config["race_a"],3)
            self.assertEqual((end-start).total_seconds(),22500)
            e["collection_end"]="2027-01-03T19:00:00-08:00"
            p.write_text(json.dumps({"schema":1,"events":[e]}))
            with self.assertRaises(Stop):
                load_event_catalog(e["slug"],p)
    def test_hard_cap_counts_attempts_before_network(self):
        client=Client("test",649)
        with patch("scripts.live_tv_snapshot.utcnow",return_value=self.now), \
             patch("scripts.live_tv_snapshot.build_opener") as opener, \
             patch("scripts.live_tv_snapshot.json.load",return_value={"data":[]}):
            self.assertEqual(client.list("matches"),[])
            self.assertEqual(client.used,650)
            with self.assertRaises(Stop):
                client.list("stations")
            self.assertEqual(opener.call_count,1)
    def test_uncapped_registered_event_counts_requests_and_stops_on_provider_error(self):
        from urllib.error import HTTPError
        import scripts.live_tv_snapshot as collector
        with patch.multiple(collector, SLUG=collector.SLUG, BASE=collector.BASE,
                            START=collector.START, END=collector.END, CAP=collector.CAP,
                            EVENT=collector.EVENT):
            collector.configure_event("4bs9ball010227","frontend/public/tv/events.json",None)
            self.assertIsNone(collector.CAP)
            client=Client("test",650)
            now=datetime(2027,1,2,21,tzinfo=timezone.utc)
            with patch.object(collector,"utcnow",return_value=now), \
                 patch.object(collector,"build_opener") as opener, \
                 patch.object(collector.json,"load",return_value={"data":[]}):
                self.assertEqual(client.list("matches"),[])
                self.assertEqual(client.used,651)
                opener.return_value.open.side_effect=HTTPError("https://example.com",429,"rate limited",{},None)
                with self.assertRaisesRegex(Stop,"HTTP 429"):
                    client.list("stations")
                self.assertEqual(client.used,652)
                self.assertEqual(opener.call_count,2)
    def test_progress_and_event_metadata(self):
        s=self.get([match(10,1,2,1,state="complete"),match(11,3,4,2)])
        self.assertEqual(s["progress"],{"completed":1,"total":2})
        self.assertEqual(s["event"],{"ball":8,"race_a":2,"race_b":2,"break_rule":"Loser breaks"})
    def test_prestart(self):
        self.assertEqual(self.get([])["phase"],"pre-start")
    def test_completed_not_queued(self):
        s=self.get([match(10,1,2,1,state="complete")])
        self.assertEqual(s["phase"],"complete")
        self.assertEqual(s["ready"],[])
    def test_missing_table_does_not_freeze_active_bracket(self):
        s=self.get([match(10,1,2,1),match(11,3,4,2)],stations({2:10})[:3])
        self.assertEqual(len(s["tables"]),4)
        self.assertEqual(s["tables"][3],{"table":"Table 4","status":"waiting","match":None,"reason":"not_listed"})
        self.assertEqual(s["tables"][1]["status"],"assigned")
        self.assertEqual([m["match"] for m in s["ready"]],["M11"])
    def test_renamed_assigned_station_is_not_double_called(self):
        st=stations({4:10})
        st[3]["attributes"]["name"]="Side table"
        s=self.get([match(10,1,2,1),match(11,3,4,2)],st)
        self.assertEqual(s["tables"][3]["reason"],"not_listed")
        self.assertEqual([m["match"] for m in s["ready"]],["M11"])
    def test_unknown_station_is_not_invented(self):
        with self.assertRaises(Stop):
            self.get([match(10,1,2,1)],stations({2:99}))
    def test_unknown_participant_fails_closed(self):
        with self.assertRaises(Stop):
            self.get([match(10,1,99,1)])
    def test_duplicate_table_assignment_fails_closed(self):
        with self.assertRaises(Stop):
            self.get([match(10,1,2,1)],stations({1:10,2:10}))

if __name__ == "__main__": unittest.main()
