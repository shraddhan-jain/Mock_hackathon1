import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  CheckCircle2,
  XCircle,
  AlertCircle,
  ExternalLink,
  Save,
  Share2,
  ArrowLeft,
  FileWarning,
} from "lucide-react";
import { toast } from "sonner";
import type { AnalysisResult, ArticleSignals, SourceBreakdownEntry, RedFlagFinding } from "@/types/analysis";

interface AnalysisLocationState {
  result: AnalysisResult;
  mode: string;
  query: string;
}

const verdictStyles: Record<string, { icon: React.ElementType; color: string; bgColor: string; borderColor: string; label: string; message: string }> = {
  Real: {
    icon: CheckCircle2,
    color: "text-green-500",
    bgColor: "bg-green-500/10",
    borderColor: "border-green-500/50",
    label: "REAL",
    message: "This content appears to be authentic and verified.",
  },
  Fake: {
    icon: XCircle,
    color: "text-destructive",
    bgColor: "bg-destructive/10",
    borderColor: "border-destructive/50",
    label: "FAKE",
    message: "This content shows signs of misinformation or fabrication.",
  },
  Uncertain: {
    icon: AlertCircle,
    color: "text-yellow-500",
    bgColor: "bg-yellow-500/10",
    borderColor: "border-yellow-500/50",
    label: "UNCERTAIN",
    message: "Unable to verify with high confidence. Exercise caution.",
  },
};

const Analysis = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as AnalysisLocationState | null;

  const articleVerdict = state?.result?.verdicts.article;
  const imageVerdict = state?.result?.verdicts.image;
  const signals = articleVerdict?.signals as ArticleSignals | undefined;

  const verdictConfig = articleVerdict ? verdictStyles[articleVerdict.verdict] : null;

  const sourceBreakdown = useMemo(() => signals?.sourceReliability.breakdown ?? [], [signals]);
  const crossReferences = useMemo(() => articleVerdict?.crossReferences ?? [], [articleVerdict]);
  const articleRedFlags = useMemo(() => articleVerdict?.redFlagAnalysis, [articleVerdict]);

  const handleSave = () => {
    toast.success("Report saved successfully!");
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Share link copied to clipboard!");
    } catch {
      toast.error("Unable to copy link");
    }
  };

  return (
    <div className="min-h-screen bg-background relative overflow-hidden">
      {/* Animated background */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 right-1/3 w-96 h-96 bg-primary/10 rounded-full blur-3xl animate-pulse-slow"></div>
        <div className="absolute bottom-0 left-1/3 w-96 h-96 bg-secondary/10 rounded-full blur-3xl animate-pulse-slow"></div>
      </div>

      <div className="relative z-10">
        {/* Header */}
        <header className="container mx-auto px-4 py-6 border-b border-border/50">
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="sm" onClick={() => navigate("/landing")} className="text-muted-foreground hover:text-foreground">
              <ArrowLeft className="mr-2" />
              Back to Search
            </Button>
            <h1 className="text-xl font-bold text-gradient">Analysis Results</h1>
            <div className="flex gap-2">
              <Button variant="ghost" size="icon" onClick={handleSave}>
                <Save className="w-4 h-4" />
              </Button>
              <Button variant="ghost" size="icon" onClick={handleShare}>
                <Share2 className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </header>

        <div className="container mx-auto px-4 py-12">
          <div className="max-w-4xl mx-auto space-y-8">
            {state ? (
              <>
                <Card className="glassmorphism p-4 animate-fade-in">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm text-muted-foreground">Analysis Mode</p>
                      <p className="text-lg font-semibold text-foreground capitalize">{state.mode}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm text-muted-foreground">Query</p>
                      <p className="text-sm text-foreground max-w-md truncate">{state.query}</p>
                    </div>
                  </div>
                </Card>

                {articleVerdict && verdictConfig ? (
                  <Card className={`glassmorphism p-12 text-center border-4 ${verdictConfig.borderColor} ${verdictConfig.bgColor} animate-fade-in`}>
                    <verdictConfig.icon className={`w-24 h-24 mx-auto mb-6 ${verdictConfig.color} animate-float`} />
                    <h2 className={`text-5xl font-bold mb-4 ${verdictConfig.color}`}>{verdictConfig.label}</h2>
                    <p className="text-xl text-muted-foreground mb-6">{verdictConfig.message}</p>
                    <div className="space-y-3 max-w-xl mx-auto">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">Confidence Score</span>
                        <span className="text-2xl font-bold text-gradient">{Math.round(articleVerdict.confidenceScore * 100)}%</span>
                      </div>
                      <Progress value={articleVerdict.confidenceScore * 100} className="h-3" />
                      <p className="text-xs text-muted-foreground">
                        Thresholds: High ≥ {Math.round(articleVerdict.thresholds.high * 100)}%, Low ≤ {Math.round(articleVerdict.thresholds.low * 100)}%
                      </p>
                    </div>
                  </Card>
                ) : (
                  <Card className="glassmorphism p-8 text-center">
                    <FileWarning className="w-10 h-10 mx-auto mb-3 text-yellow-500" />
                    <p className="text-muted-foreground">Unable to read analysis verdict. Please run a new analysis.</p>
                  </Card>
                )}

                {signals && (
                  <Card className="glassmorphism p-8 animate-fade-in" style={{ animationDelay: "0.2s" }}>
                    <h3 className="text-xl font-bold text-foreground mb-6">Signal Breakdown</h3>
                    <div className="grid gap-4 md:grid-cols-2">
                      {Object.entries(signals).map(([key, value]) => (
                        <div key={key} className="rounded-lg border border-border/40 p-4 bg-muted/20">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm text-muted-foreground uppercase tracking-wide">{key.replace(/([A-Z])/g, " $1").trim()}</p>
                              <p className="text-foreground font-semibold text-lg">
                                Score {Math.round(value.score * 100)}%
                              </p>
                            </div>
                            <div className="text-right text-sm text-muted-foreground">
                              <p>Weight {Math.round(value.weight * 100)}%</p>
                            </div>
                          </div>
                          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                            {value.findings.slice(0, 3).map((finding, index) => (
                              <li key={`${key}-finding-${index}`}>{finding}</li>
                            ))}
                            {value.findings.length === 0 && <li>No findings reported</li>}
                          </ul>
                          {key === "languageAnalysis" && value.categories.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {value.categories.map((category) => (
                                <span key={category} className="px-2 py-1 text-xs rounded-full bg-secondary/30 text-secondary-foreground">
                                  {category}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                <Card className="glassmorphism p-8 animate-fade-in" style={{ animationDelay: "0.35s" }}>
                  <h3 className="text-xl font-bold text-foreground mb-4">Source Reliability Breakdown</h3>
                  {sourceBreakdown.length ? (
                    <div className="space-y-3">
                      {sourceBreakdown.map((entry: SourceBreakdownEntry, index) => (
                        <div key={`${entry.domain}-${index}`} className="flex items-center justify-between rounded-lg border border-border/30 p-3">
                          <div>
                            <p className="font-semibold text-foreground">{entry.domain}</p>
                            <p className="text-xs uppercase text-muted-foreground tracking-wide">{entry.label}</p>
                          </div>
                          <span className="text-sm font-bold text-gradient">{Math.round(entry.score * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground text-sm">Source reliability data unavailable.</p>
                  )}
                </Card>

                <Card className="glassmorphism p-8 animate-fade-in" style={{ animationDelay: "0.5s" }}>
                  <h3 className="text-xl font-bold text-foreground mb-6">Cross References</h3>
                  {crossReferences.length ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      {crossReferences.map((reference, index) => (
                        <div key={`${reference.type}-${index}`} className="border border-border/30 rounded-lg p-4 bg-muted/20">
                          <p className="text-sm text-muted-foreground uppercase">{reference.type}</p>
                          <p className="text-sm text-foreground mt-2">{reference.description}</p>
                          <p className="text-xs text-muted-foreground mt-3">Confidence: {reference.confidence}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground text-sm">No cross references generated.</p>
                  )}
                </Card>

                {articleRedFlags && (
                  <Card className="glassmorphism p-8 animate-fade-in" style={{ animationDelay: "0.65s" }}>
                    <h3 className="text-xl font-bold text-foreground mb-4">Red Flag Summary</h3>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-lg border border-border/30 p-4">
                        <p className="text-sm text-muted-foreground">Total Flags</p>
                        <p className="text-2xl font-bold text-foreground">{articleRedFlags.totalFlags}</p>
                      </div>
                      <div className="rounded-lg border border-border/30 p-4">
                        <p className="text-sm text-muted-foreground">Verified</p>
                        <p className="text-2xl font-bold text-green-500">{articleRedFlags.verifiedFlags}</p>
                      </div>
                      <div className="rounded-lg border border-border/30 p-4">
                        <p className="text-sm text-muted-foreground">Unverified</p>
                        <p className="text-2xl font-bold text-yellow-500">{articleRedFlags.unverifiedFlags}</p>
                      </div>
                    </div>

                    {(articleRedFlags.details.verified.length || articleRedFlags.details.unverified.length) && (
                      <div className="mt-6 space-y-4">
                        {[{ title: "Verified", data: articleRedFlags.details.verified }, { title: "Unverified", data: articleRedFlags.details.unverified }].map(({ title, data }) => (
                          <div key={title}>
                            <h4 className="text-sm font-semibold text-foreground uppercase tracking-wide mb-2">{title} Flags</h4>
                            {data.length ? (
                              <ul className="space-y-2 text-sm text-muted-foreground">
                                {data.map((flag: RedFlagFinding, index) => (
                                  <li key={`${title}-${flag.text}-${index}`} className="border border-border/30 rounded-lg p-3 bg-muted/10">
                                    <p className="font-medium text-foreground">{flag.text}</p>
                                    <p className="text-xs uppercase tracking-wide text-muted-foreground">{flag.type}</p>
                                    {flag.sources && flag.sources.length > 0 && (
                                      <div className="mt-2 space-y-1">
                                        {flag.sources.map((source, sourceIndex) => (
                                          <a key={`${flag.text}-source-${sourceIndex}`} href={source.url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline flex items-center gap-1">
                                            {source.title}
                                            <ExternalLink className="w-3 h-3" />
                                          </a>
                                        ))}
                                      </div>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-xs text-muted-foreground">No {title.toLowerCase()} flags.</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                )}

                <Card className="glassmorphism p-8 animate-fade-in" style={{ animationDelay: "0.8s" }}>
                  <h3 className="text-xl font-bold text-foreground mb-4">Evidence</h3>
                  <div className="space-y-6">
                    <div>
                      <h4 className="text-sm font-semibold text-muted-foreground uppercase mb-2">News Articles</h4>
                      {state.result.evidence.newsArticles.length ? (
                        <div className="space-y-3">
                          {state.result.evidence.newsArticles.map((article, index) => (
                            <a
                              key={`${article.url}-${index}`}
                              href={article.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block border border-border/30 rounded-lg p-3 hover:bg-muted/30 transition-colors"
                            >
                              <p className="text-sm font-medium text-foreground">{article.title}</p>
                              <p className="text-xs text-muted-foreground mt-1">
                                {article.source || "Unknown source"} • {article.publishedAt ? new Date(article.publishedAt).toLocaleDateString() : "Unknown date"}
                              </p>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">No related articles found.</p>
                      )}
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-muted-foreground uppercase mb-2">Fact Checks</h4>
                      {state.result.evidence.factChecks.length ? (
                        <div className="space-y-3">
                          {state.result.evidence.factChecks.map((check, index) => (
                            <a
                              key={`${check.url}-${index}`}
                              href={check.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block border border-border/30 rounded-lg p-3 hover:bg-muted/30 transition-colors"
                            >
                              <p className="text-sm font-medium text-foreground">{check.text}</p>
                              <p className="text-xs text-muted-foreground mt-1">{check.publisher || "Unknown publisher"} • {check.rating}</p>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">No fact checks found.</p>
                      )}
                    </div>

                    <div>
                      <h4 className="text-sm font-semibold text-muted-foreground uppercase mb-2">Reddit Discussions</h4>
                      {state.result.evidence.redditPosts.length ? (
                        <div className="space-y-3">
                          {state.result.evidence.redditPosts.map((post, index) => (
                            <a
                              key={`${post.url}-${index}`}
                              href={post.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block border border-border/30 rounded-lg p-3 hover:bg-muted/30 transition-colors"
                            >
                              <p className="text-sm font-medium text-foreground">{post.title}</p>
                              <p className="text-xs text-muted-foreground mt-1">
                                r/{post.subreddit} • ↑ {post.score} • 💬 {post.comments}
                              </p>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">No Reddit discussions found.</p>
                      )}
                    </div>
                  </div>
                </Card>

                {imageVerdict && imageVerdict.verdict && (
                  <Card className="glassmorphism p-8 animate-fade-in" style={{ animationDelay: "0.95s" }}>
                    <h3 className="text-xl font-bold text-foreground mb-4">Image Analysis</h3>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-lg border border-border/30 p-4">
                        <p className="text-sm text-muted-foreground">Verdict</p>
                        <p className="text-lg font-semibold text-foreground">{imageVerdict.verdict}</p>
                      </div>
                      <div className="rounded-lg border border-border/30 p-4">
                        <p className="text-sm text-muted-foreground">OCR Confidence</p>
                        <p className="text-lg font-semibold text-foreground">{Math.round(imageVerdict.ocrConfidence)}%</p>
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground mt-4 whitespace-pre-wrap">{imageVerdict.extractedText || "OCR extracted no text."}</p>
                    {imageVerdict.redFlags.length > 0 && (
                      <div className="mt-4">
                        <h4 className="text-sm font-semibold text-muted-foreground uppercase mb-2">Image Red Flags</h4>
                        <ul className="space-y-2 text-sm text-muted-foreground">
                          {imageVerdict.redFlags.map((flag, index) => (
                            <li key={`${flag.text}-${index}`} className="border border-border/30 rounded-lg p-3 bg-muted/20">
                              <p className="font-medium text-foreground">{flag.text}</p>
                              <p className="text-xs uppercase tracking-wide text-muted-foreground">{flag.type}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </Card>
                )}

                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                  <Button variant="neon" size="lg" onClick={() => navigate("/landing")}>Analyze Another</Button>
                  <Button variant="glass" size="lg" onClick={handleSave}>
                    <Save className="mr-2" />
                    Save Report
                  </Button>
                </div>
              </>
            ) : (
              <Card className="glassmorphism p-12 text-center">
                <p className="text-muted-foreground">No analysis data available. Please return to input screen.</p>
                <Button className="mt-4" onClick={() => navigate("/input")}>Go back to Input</Button>
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Analysis;
