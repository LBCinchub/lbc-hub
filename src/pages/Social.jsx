import React, { useState, useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { Send, Users, Search, X, Bookmark, Filter, Globe, UserCheck, Video, Image, ArrowLeft } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";

import CreatePost from '../components/social/CreatePost';
import PostCard from '../components/social/PostCard';
import PostCardSkeleton from '../components/social/PostCardSkeleton';
import PostModal from '../components/social/PostModal';
import NotificationBell from '../components/social/NotificationBell';
import DirectMessages from '../components/social/DirectMessages';
import GoLiveModal from '../components/social/GoLiveModal';
import UserProfileModal from '../components/social/UserProfileModal';
import SuggestedPosts from '../components/social/SuggestedPosts';
import TrendingWidget from '../components/social/TrendingWidget';
import MemberSearch from '../components/social/MemberSearch';
import { Loader2 } from 'lucide-react';
import { TOPICS } from '../components/social/TopicSelector';
import { Settings as SettingsIcon } from 'lucide-react';
import LuminaStreakBadge from '../components/social/LuminaStreakBadge';
import TwinConversationFeed from '../components/social/TwinConversationFeed';

const BOT_EMAILS = ['ai.mod@lbchub.ai', 'community.bot@lbchub.ai', 'zara.roast@lbchub.ai']; // AI bot identities

export default function Social() {
  const [user, setUser] = useState(null);
  const [chatMessage, setChatMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  const [profileTarget, setProfileTarget] = useState(null);
  const [activeTopic, setActiveTopic] = useState(null);
  const [feedTab, setFeedTab] = useState('forYou'); // 'forYou' | 'following' | 'videos' | 'photos'
  const [showMemberSearch, setShowMemberSearch] = useState(false);
  const [streakData, setStreakData] = useState(null);
  const [selectedPostId, setSelectedPostId] = useState(null);
  const [selectedPost, setSelectedPost] = useState(null);
  const [searchParams] = useSearchParams();

  const [userLoaded, setUserLoaded] = useState(false);
  const [postsReady, setPostsReady] = useState(false);

  const { data: follows = [] } = useQuery({
    queryKey: ['follows', user?.email],
    queryFn: () => base44.entities.Follow.filter({ follower_email: user.email }),
    enabled: !!user && postsReady, // delay until posts loaded
    retry: false,
    staleTime: Infinity,
  });
  const followingEmails = new Set(follows.map(f => f.following_email));
  const queryClient = useQueryClient();
  const chatEndRef = useRef(null);

  useEffect(() => {
    base44.auth.me().then(u => {
      setUser(u);
      setUserLoaded(true);
      // Delay streak fetch so it doesn't compete with posts
      setTimeout(() => {
        base44.entities.LuminaStreak.filter({ user_email: u.email }).then(records => {
          if (records.length > 0) setStreakData(records[0]);
        }).catch(() => { /* intentional silent catch */ });
      }, 2000);
    }).catch(() => { setUserLoaded(true); });
    window.scrollTo(0, 0);
    const postId = searchParams.get('post');
    if (postId) {
      setSelectedPostId(postId);
      // Delay post lookup to avoid burst on load
      setTimeout(() => {
        base44.entities.Post.filter({ id: postId }).then(res => {
          if (res.length > 0) setSelectedPost(res[0]);
        }).catch(() => { /* intentional silent catch */ });
      }, 1000);
    }
  }, [searchParams]);

  const [postLimit, setPostLimit] = useState(20);

  const { data: posts = [], isLoading: postsLoading } = useQuery({
    queryKey: ['posts', postLimit],
    queryFn: async () => {
      const result = await base44.entities.Post.list('-created_date', postLimit);
      setPostsReady(true);
      return result;
    },
    refetchInterval: false,
    retry: false,
    staleTime: 5 * 60 * 1000,
      });
  const { data: shares = [] } = useQuery({
      queryKey: ['shares'],
    queryFn: () => base44.entities.Share.list('-created_date', 100),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const { data: bots = [] } = useQuery({
    queryKey: ['aiBots'],
    queryFn: () => base44.entities.AIBot.filter({ is_active: true }, '-created_date', 10),
    enabled: postsReady, // only after posts loaded
    refetchInterval: false,
    retry: false,
    staleTime: Infinity,
  });

  const [chatMessages, setChatMessages] = useState([]);
  useEffect(() => {
    // Initial load
    base44.entities.ChatMessage.list('-created_date', 50).then(msgs => {
      setChatMessages(msgs.filter(m => !m.session_id));
    }).catch(() => { /* intentional silent catch */ });

    // Real-time subscription — Zara and others appear instantly
    const unsub = base44.entities.ChatMessage.subscribe((event) => {
      if (event.data?.session_id) return; // skip private chats
      if (event.type === 'create') {
        setChatMessages(prev => [event.data, ...prev].slice(0, 50));
      } else if (event.type === 'delete') {
        setChatMessages(prev => prev.filter(m => m.id !== event.id));
      }
    });
    return () => unsub();
  }, []);

  const sendChatMutation = useMutation({
    mutationFn: async ({ content }) => {
      const res = await base44.functions.invoke('sendCommunityChat', { content });
      return res.data;
    },
    onMutate: ({ content }) => {
      // Optimistically add the message immediately
      const optimistic = {
        id: `optimistic-${Date.now()}`,
        content,
        author_name: user?.full_name || user?.email,
        author_email: user?.email,
        created_date: new Date().toISOString(),
      };
      queryClient.setQueryData(['chatMessages'], (old = []) => [optimistic, ...old]);
      setChatMessage('');
      return { optimistic };
    },
    onSuccess: (data, _vars, context) => {
      // Replace optimistic message with real one
      queryClient.setQueryData(['chatMessages'], (old = []) =>
        old.map(m => m.id === context.optimistic.id ? (data?.message || m) : m)
      );
    },
    onError: (_err, _vars, context) => {
      // Remove optimistic message on failure
      queryClient.setQueryData(['chatMessages'], (old = []) =>
        old.filter(m => m.id !== context?.optimistic?.id)
      );
    }
  });

  const handleSendChat = (e) => {
    e.preventDefault();
    if (!chatMessage.trim() || !user || sendChatMutation.isPending) return;
    sendChatMutation.mutate({ content: chatMessage });
  };

  const handleStartLive = async () => {
    if (!user) return;
    await base44.entities.Post.create({
      content: `${user.full_name || user.email} is live! 🔴`,
      author_name: user.full_name || user.email,
      author_email: user.email,
      likes: 0,
      liked_by: [],
      is_live: true,
      media_type: 'live',
      media_urls: [],
    });
    queryClient.invalidateQueries({ queryKey: ['posts'] });
  };

    const handleRequireSignIn = () => base44.auth.redirectToLogin();
  const handleDmUser = (email, name) => {
    if (!user || email === user.email) return;
    window.__openDM?.(email, name);
  };

  const handleViewProfile = (targetUser) => {
    setProfileTarget(targetUser);
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  return (
    <div className="min-h-screen bg-zinc-950 py-4 sm:py-8 px-3 sm:px-4 w-full overflow-x-hidden">
      <div className="max-w-7xl mx-auto w-full">
        {/* Header */}
        <div className="flex items-center justify-between mb-4 sm:mb-8 w-full">
          <div className="flex-1 min-w-0">
            <h1 className="text-xl sm:text-4xl font-bold mb-1 truncate">Social Hub</h1>
            <p className="text-xs sm:text-base text-zinc-400 hidden sm:block truncate">Connect, share, and engage with the community</p>
            {streakData && <div className="mt-1"><LuminaStreakBadge streak={streakData.current_streak} sparks={streakData.total_sparks} compact /></div>}
          </div>
          {user && (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <div className="relative">
                <button
                  onClick={() => setShowMemberSearch(!showMemberSearch)}
                  title="Find Members"
                  className="p-1.5 sm:p-2 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-zinc-400 hover:text-indigo-400"
                >
                  <Users className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
                {showMemberSearch && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="absolute top-full right-0 mt-2 w-64 bg-zinc-900 border border-white/10 rounded-lg shadow-xl z-[9999]"
                  >
                    <div className="p-3">
                      <MemberSearch onViewProfile={(profile) => {
                        setProfileTarget(profile);
                        setShowMemberSearch(false);
                      }} />
                    </div>
                  </motion.div>
                )}
              </div>
              <Link to={createPageUrl('FollowedPosts')} title="Saved Posts" className="p-1.5 sm:p-2 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-zinc-400 hover:text-indigo-400">
                <Bookmark className="w-4 h-4 sm:w-5 sm:h-5" />
              </Link>
              <Link to={createPageUrl('Settings')} title="Settings" className="p-1.5 sm:p-2 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-zinc-400 hover:text-indigo-400">
                <SettingsIcon className="w-4 h-4 sm:w-5 sm:h-5" />
              </Link>
              <NotificationBell user={user} />
              <DirectMessages user={user} />
            </div>
          )}
        </div>

        <div className="grid lg:grid-cols-3 gap-4 lg:gap-6 w-full">
          {/* Main Feed */}
          <div className="lg:col-span-2 space-y-4 lg:space-y-5 w-full min-w-0">
            {user ? (
              <CreatePost user={user} onGoLive={() => setGoLiveOpen(true)} />
            ) : null}

            {/* Feed Tabs */}
            <div className="flex items-center gap-1 p-1 glass rounded-2xl overflow-x-auto scrollbar-hide w-full">
              {[
                { key: 'forYou', label: 'For You', icon: Globe },
                { key: 'following', label: 'Following', icon: UserCheck },
                { key: 'videos', label: 'Videos', icon: Video },
                { key: 'photos', label: 'Photos', icon: Image },
              ].map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => setFeedTab(key)}
                  className={`flex items-center gap-1 px-2.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all flex-1 justify-center whitespace-nowrap ${
                    feedTab === key
                      ? 'bg-indigo-600 text-white'
                      : 'text-zinc-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="hidden xs:inline">{label}</span>
                </button>
              ))}
            </div>

            {/* Search Bar */}
            <div className="relative w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 flex-shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search posts..."
                className="w-full bg-white/5 border border-white/10 rounded-xl py-2.5 pl-9 pr-10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500 transition-colors"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white flex-shrink-0">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Topic Filter Bar */}
            <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-hide w-full">
              {activeTopic ? (
                <button
                  onClick={() => setActiveTopic(null)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white transition-all whitespace-nowrap flex-shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
              ) : (
                <Filter className="w-4 h-4 text-zinc-500 flex-shrink-0" />
              )}
              <button
                onClick={() => setActiveTopic(null)}
                className={`px-2.5 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap flex-shrink-0 ${!activeTopic ? 'bg-indigo-600 text-white' : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white'}`}
              >
                All
              </button>
              {TOPICS.filter(t => posts.some(p => p.topics?.includes(t))).map(topic => (
                <button
                  key={topic}
                  onClick={() => setActiveTopic(activeTopic === topic ? null : topic)}
                  className={`px-2.5 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap flex-shrink-0 ${activeTopic === topic ? 'bg-indigo-600 text-white' : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-white'}`}
                >
                  #{topic}
                </button>
              ))}
            </div>

            {!user && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass rounded-2xl p-6 sm:p-8 text-center">
                <p className="text-sm sm:text-base text-zinc-400 mb-3">Sign in to post and interact</p>
                <Button onClick={() => base44.auth.redirectToLogin()} className="btn-primary rounded-full px-6 text-sm sm:text-base">
                  Sign In
                </Button>
              </motion.div>
            )}



            {/* Feed */}
             {(() => {
               let filteredPosts = posts;

               // Feed tab filter
               if (feedTab === 'following') {
                 filteredPosts = filteredPosts.filter(p => followingEmails.has(p.author_email));
               } else if (feedTab === 'videos') {
                 filteredPosts = filteredPosts.filter(p => p.media_type === 'video' || p.media_type === 'live');
               } else if (feedTab === 'photos') {
                 filteredPosts = filteredPosts.filter(p => p.media_type === 'image');
               }

               if (searchQuery.trim()) {
                 filteredPosts = filteredPosts.filter(p =>
                   p.content?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                   p.author_name?.toLowerCase().includes(searchQuery.toLowerCase())
                 );
               }
               if (activeTopic) {
                 filteredPosts = filteredPosts.filter(p => 
                   p.topics?.includes(activeTopic) || 
                   p.content?.toLowerCase().includes(`#${activeTopic.toLowerCase()}`)
                 );
               }
      // Include reposts alongside posts
      const feedItems = filteredPosts.map(p => ({ key: p.id, post: p, sharedBy: null, sortDate: p.created_date }));
      shares.forEach(share => {
        const original = filteredPosts.find(p => p.id === share.post_id);
        if (!original) return;
        feedItems.push({ key: 'share-' + share.id, post: original, sharedBy: { name: share.sharer_name, avatar_url: share.sharer_avatar, email: share.sharer_email }, sortDate: share.created_at });
      });
      feedItems.sort((a, b) => new Date(b.sortDate) - new Date(a.sortDate));
               return (
                                  <div className="space-y-4">
                    {postsLoading ? (
                      [...Array(3)].map((_, i) => (
                        <PostCardSkeleton key={i} />
                     ))
                   ) : feedItems.length === 0 ? (
                     <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass rounded-2xl p-8 sm:p-12 text-center">
                       <Search className="w-12 h-12 sm:w-16 sm:h-16 mx-auto text-zinc-600 mb-3 sm:mb-4" />
                       <h3 className="text-lg sm:text-xl font-semibold mb-2">{searchQuery ? 'No posts found' : 'No posts yet'}</h3>
                       <p className="text-sm sm:text-base text-zinc-400">{searchQuery ? `No results for "${searchQuery}"` : 'Be the first to share something!'}</p>
                     </motion.div>
                   ) : (
                     <>
                       {feedItems.map(item => (
                         <div key={item.key}>
                           <PostCard
                             post={item.post}
                             sharedBy={item.sharedBy}
                             onRequireSignIn={handleRequireSignIn}
                             user={user}
                             onDmUser={handleDmUser}
                             onViewProfile={handleViewProfile}
                             onHashtagClick={(tag) => {
                               setActiveTopic(tag);
                               window.scrollTo({ top: 0, behavior: 'smooth' });
                             }}
                           />
                         </div>
                       ))}
                       {posts.length >= postLimit && (
                         <button
                           onClick={() => setPostLimit(prev => prev + 20)}
                           className="w-full py-3 text-sm text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 rounded-2xl transition-colors"
                         >
                           Load more posts
                         </button>
                       )}
                     </>
                   )}
                   </div>
               );
             })()}
          </div>

          {/* Sidebar */}
           <div className="lg:col-span-1 space-y-4 hidden lg:block">

            {/* Twin AI Dialogue */}
            <TwinConversationFeed />

            {/* Trending Topics */}
            <TrendingWidget 
              posts={posts} 
              onTopicClick={(topic) => setActiveTopic(topic)} 
            />

            {/* Suggested Posts */}
            {user && (
              <motion.div
                className="glass rounded-2xl overflow-hidden"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1 }}
              >
                <SuggestedPosts user={user} allPosts={posts} onViewProfile={handleViewProfile} />
              </motion.div>
            )}

            {/* Community Chat */}
            <motion.div
              className="glass rounded-2xl overflow-hidden sticky top-24"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
            >
              <div className="p-4 border-b border-white/10">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    Community Chat
                  </h3>
                  <span className="text-xs text-zinc-500">{chatMessages.length} msgs</span>
                </div>
              </div>

              <ScrollArea className="h-[340px] p-4">
                <div className="space-y-4">
                  {[...chatMessages].reverse().map((msg) => {
                    const isAIMod = msg.author_email === BOT_EMAILS[0] || msg.author_email === BOT_EMAILS[1];
                    const isZara = msg.author_email === BOT_EMAILS[2];
                    const isLumina = msg.author_email === 'lumina.ai@lbchub.ai';
                    const isMine = msg.author_email === user?.email;
                    return (
                    <div
                      key={msg.id}
                      className={`flex gap-3 ${isMine ? 'flex-row-reverse' : ''}`}
                    >
                      <Avatar className="w-8 h-8 flex-shrink-0">
                        {isZara ? (
                          <AvatarFallback className="bg-gradient-to-br from-orange-500 to-pink-600 text-white text-xs">😈</AvatarFallback>
                        ) : isLumina ? (
                          <AvatarFallback className="bg-gradient-to-br from-violet-500 to-indigo-600 text-white text-xs">🌙</AvatarFallback>
                        ) : isAIMod ? (
                          <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-xs">🤖</AvatarFallback>
                        ) : (
                          <AvatarFallback className="bg-gradient-to-br from-indigo-500 to-purple-600 text-white text-xs">
                            {msg.author_name?.[0]?.toUpperCase() || '?'}
                          </AvatarFallback>
                        )}
                      </Avatar>
                      <div className={`max-w-[75%] ${isMine ? 'items-end flex flex-col' : ''}`}>
                        <p className={`text-xs mb-1 ${isMine ? 'text-right text-zinc-500' : isZara ? 'text-orange-400 font-bold' : isLumina ? 'text-violet-400 font-medium' : isAIMod ? 'text-emerald-400 font-medium' : 'text-zinc-500'}`}>
                          {msg.author_name}{isZara && ' 🔥'}{isLumina && ' 🌙'}
                        </p>
                        <div className={`rounded-2xl px-3 py-2 text-sm ${
                          isMine
                            ? 'bg-gradient-to-r from-indigo-600 to-purple-600'
                            : isZara
                            ? 'bg-gradient-to-r from-orange-950/80 to-pink-950/80 border border-orange-500/40 text-orange-100'
                            : isLumina
                            ? 'bg-gradient-to-r from-violet-950/80 to-indigo-950/80 border border-violet-500/40 text-violet-100'
                            : isAIMod
                            ? 'bg-emerald-950/60 border border-emerald-500/30 text-emerald-100'
                            : 'bg-white/10'
                        }`}>
                          {msg.content}
                        </div>
                      </div>
                    </div>
                  );})}
                  <div ref={chatEndRef} />
                </div>
              </ScrollArea>

              {user ? (
                <form onSubmit={handleSendChat} className="p-4 border-t border-white/10">
                  <div className="flex items-center gap-2">
                    <Input
                      value={chatMessage}
                      onChange={(e) => setChatMessage(e.target.value)}
                      placeholder="Type a message..."
                      className="bg-white/5 border-white/10 text-white placeholder:text-zinc-500"
                    />
                    <Button
                      type="submit"
                      size="icon"
                      disabled={!chatMessage.trim() || sendChatMutation.isPending}
                      className="btn-primary rounded-full flex-shrink-0"
                    >
                      {sendChatMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    </Button>
                  </div>
                  {sendChatMutation.isError && (
                    <p className="text-xs text-red-400 mt-1">Failed to send. Please try again in a moment.</p>
                  )}
                </form>
              ) : (
                <div className="p-4 border-t border-white/10 text-center">
                  <button
                    onClick={() => base44.auth.redirectToLogin()}
                    className="text-indigo-400 hover:text-indigo-300 text-sm"
                  >
                    Sign in to chat
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        </div>
      </div>

      {/* Go Live Modal */}
      <GoLiveModal
        open={goLiveOpen}
        onClose={() => setGoLiveOpen(false)}
        onStartLive={handleStartLive}
      />

      {/* User Profile Modal */}
      <AnimatePresence>
        {profileTarget && (
          <UserProfileModal
            targetUser={profileTarget}
            currentUser={user}
            onClose={() => setProfileTarget(null)}
          />
        )}
      </AnimatePresence>

      {/* Post Modal */}
      {selectedPostId && (
        <PostModal
          isOpen={!!selectedPostId}
          post={posts.find(p => p.id === selectedPostId) || selectedPost}
          onClose={() => { setSelectedPostId(null); setSelectedPost(null); }}
          onRequireSignIn={handleRequireSignIn}
          user={user}
          onDmUser={handleDmUser}
          onViewProfile={handleViewProfile}
          onHashtagClick={(tag) => {
            setActiveTopic(tag);
            setSelectedPostId(null);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}
    </div>
  );
}
